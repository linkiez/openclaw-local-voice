#!/usr/bin/env bash
# Builds, tests, and deploys the voice node runtime and, optionally, the
# Gateway plugin. Each deployed copy keeps a one-step backup.
#
# Usage: npm run deploy -- [--gateway] [--skip-tests]
# Settings (environment or ./deploy.env, which Git ignores):
#   OPENCLAW_VOICE_DIR    voice node install dir (default ~/.local/share/openclaw-local-voice)
#   OPENCLAW_GATEWAY_SSH  SSH target of the Gateway host; required with --gateway
set -euo pipefail

cd "$(dirname "$0")/.."
if [[ -f deploy.env ]]; then
  # shellcheck disable=SC1091
  source deploy.env
fi

VOICE_DIR="${OPENCLAW_VOICE_DIR:-$HOME/.local/share/openclaw-local-voice}"
SERVICE="openclaw-voice-assistant.service"
UNIT_DIR="$HOME/.config/systemd/user"
PLUGIN_DIR=".openclaw/extensions/openclaw-local-voice-outbound"
PLUGIN_FILES=(index.mjs sender.mjs openclaw.plugin.json package.json)
DEPLOY_GATEWAY=false
RUN_TESTS=true

for argument in "$@"; do
  case "$argument" in
    --gateway) DEPLOY_GATEWAY=true ;;
    --skip-tests) RUN_TESTS=false ;;
    *) echo "Unknown option: $argument" >&2; exit 2 ;;
  esac
done

log() { printf '\n==> %s\n' "$*"; }

wait_for_voice_service() {
  local deadline=$((SECONDS + 90))
  local since
  since="$(date '+%Y-%m-%d %H:%M:%S')"
  systemctl --user restart "$SERVICE"
  until journalctl --user -u "$SERVICE" --since "$since" --no-pager |
    grep -q "Listening locally for OpenClaw"; do
    if ((SECONDS > deadline)) || ! systemctl --user is-active --quiet "$SERVICE"; then
      echo "Voice service did not become ready; recent log:" >&2
      journalctl --user -u "$SERVICE" --since "$since" --no-pager | tail -20 >&2
      exit 1
    fi
    sleep 2
  done
  # Kokoro loads on the GPU and may fail while another program holds its
  # memory; the worker retries on the next request, so this only warns.
  sleep 15
  if journalctl --user -u "$SERVICE" --since "$since" --no-pager |
    grep -q "Kokoro TTS warm-up failed"; then
    echo "Warning: Kokoro warm-up failed (GPU busy?); it retries on the next request" >&2
  fi
}

if [[ "$RUN_TESTS" == true ]]; then
  log "Running tests"
  npm test
else
  log "Building"
  npm run build
fi

log "Deploying voice node runtime to $VOICE_DIR"
[[ -d "$VOICE_DIR" ]] || { echo "Missing $VOICE_DIR; install the project first" >&2; exit 1; }
rm -rf "$VOICE_DIR/dist.prev"
[[ -d "$VOICE_DIR/dist" ]] && cp -a "$VOICE_DIR/dist" "$VOICE_DIR/dist.prev"
mkdir -p "$VOICE_DIR/dist" "$VOICE_DIR/tools"
rsync -a --delete dist/src dist/tools "$VOICE_DIR/dist/"
install -m 644 tools/kokoro_tts_worker.py "$VOICE_DIR/tools/kokoro_tts_worker.py"
if ! cmp -s package-lock.json "$VOICE_DIR/package-lock.json"; then
  log "Dependencies changed; installing production packages"
  install -m 644 package.json package-lock.json "$VOICE_DIR/"
  # Install scripts are skipped: onnxruntime-node would fetch CUDA binaries,
  # but Whisper runs on CPU with the prebuilt binaries in the package.
  (cd "$VOICE_DIR" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
fi
if ! cmp -s "systemd/$SERVICE" "$UNIT_DIR/$SERVICE"; then
  log "Updating the systemd unit"
  cp -p "$UNIT_DIR/$SERVICE" "$UNIT_DIR/$SERVICE.prev" 2>/dev/null || true
  install -Dm 644 "systemd/$SERVICE" "$UNIT_DIR/$SERVICE"
  systemctl --user daemon-reload
fi
log "Restarting the voice service"
wait_for_voice_service
echo "Voice service is ready (previous build in $VOICE_DIR/dist.prev)"

if [[ "$DEPLOY_GATEWAY" == true ]]; then
  : "${OPENCLAW_GATEWAY_SSH:?Set OPENCLAW_GATEWAY_SSH to deploy the Gateway plugin}"
  log "Checking the Gateway plugin on $OPENCLAW_GATEWAY_SSH"
  changed=()
  for file in "${PLUGIN_FILES[@]}"; do
    remote_hash="$(ssh -o BatchMode=yes "$OPENCLAW_GATEWAY_SSH" \
      "sha256sum '$PLUGIN_DIR/$file' 2>/dev/null | cut -d' ' -f1" || true)"
    local_hash="$(sha256sum "gateway/local-voice-outbound/$file" | cut -d' ' -f1)"
    [[ "$remote_hash" == "$local_hash" ]] || changed+=("$file")
  done
  if ((${#changed[@]} == 0)); then
    echo "Gateway plugin is up to date"
  else
    echo "Updating: ${changed[*]}"
    ssh -o BatchMode=yes "$OPENCLAW_GATEWAY_SSH" \
      "cd '$PLUGIN_DIR' && for f in ${changed[*]}; do [ -f \"\$f\" ] && cp -p \"\$f\" \"\$f.prev\"; done; true"
    for file in "${changed[@]}"; do
      scp -q -o BatchMode=yes "gateway/local-voice-outbound/$file" \
        "$OPENCLAW_GATEWAY_SSH:$PLUGIN_DIR/$file"
    done
    ssh -o BatchMode=yes "$OPENCLAW_GATEWAY_SSH" \
      'systemctl --user restart openclaw-gateway && sleep 10 && systemctl --user is-active openclaw-gateway'
    echo "Gateway restarted. Sessions opened before this change keep the old tool schema;"
    echo "say \"nova conversa\" to the voice assistant to refresh its session."
  fi
fi
