import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

function positiveNumber(name: string, defaultValue: number): number {
  const configuredValue = process.env[name];
  const value = configuredValue === undefined ? defaultValue : Number(configuredValue);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive number`);
  }
  return value;
}

function positiveInteger(name: string, defaultValue: number): number {
  const value = positiveNumber(name, defaultValue);
  if (!Number.isInteger(value)) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}

const moduleDirectory = dirname(fileURLToPath(import.meta.url));
const projectDirectory = resolve(moduleDirectory, "../..");
const voiceDataDirectory = resolve(
  process.env.OPENCLAW_VOICE_DATA_DIR ??
    join(homedir(), ".local/share/openclaw-voice"),
);
const configuredWhisperModel =
  process.env.VOICE_WHISPER_MODEL ?? process.env.VOICE_WAKE_MODEL ?? "small";
const whisperModel = configuredWhisperModel.startsWith("onnx-community/")
  ? configuredWhisperModel
  : `onnx-community/whisper-${configuredWhisperModel}`;
const openClawCommand =
  process.env.OPENCLAW_COMMAND ?? process.env.OPENCLAW_CLI ?? "openclaw";

const DEFAULT_AGENT_ALIASES =
  "monitor=infra-monitor,infra=infra-monitor,infra monitor=infra-monitor," +
  "segurança=security-expert,security=security-expert," +
  "jcm=jcm-owner,j c m=jcm-owner,principal=main,main=main";

const DEFAULT_AGENT_VOICES = "security-expert=pm_alex";

function keyValueMap(
  name: string,
  defaultValue: string,
  valuePattern: RegExp,
): Readonly<Record<string, string>> {
  const entries: Record<string, string> = {};
  const configured = process.env[name] ?? defaultValue;
  for (const entry of configured.split(",").filter((part) => part.trim())) {
    const [key, value, ...extra] = entry.split("=").map((part) => part.trim());
    if (!key || !value || extra.length > 0 || !valuePattern.test(value)) {
      throw new Error(`${name} must be a comma-separated list of key=value pairs`);
    }
    entries[key] = value;
  }
  return Object.freeze(entries);
}

function ratio(name: string, defaultValue: number): number {
  const value = positiveNumber(name, defaultValue);
  if (value > 1) {
    throw new Error(`${name} must be between 0 and 1`);
  }
  return value;
}

if (!openClawCommand.trim()) {
  throw new Error("OPENCLAW_COMMAND must not be empty");
}

/** Validated paths and runtime options shared by the voice modules. */
export const appConfig = Object.freeze({
  projectDirectory,
  voiceDataDirectory,
  whisperModel,
  whisperCacheDirectory: join(voiceDataDirectory, "models/whisper"),
  kokoroModelPath: join(
    voiceDataDirectory,
    "models/kokoro/kokoro-v1.0.onnx",
  ),
  kokoroVoicesPath: join(voiceDataDirectory, "models/kokoro/voices-v1.0.bin"),
  kokoroWorkerPath: join(projectDirectory, "tools/kokoro_tts_worker.py"),
  ttsPython:
    process.env.OPENCLAW_TTS_PYTHON ??
    join(voiceDataDirectory, "venv/bin/python"),
  microphoneSource: process.env.VOICE_MIC_SOURCE ?? "default",
  rmsThreshold: positiveInteger("VOICE_RMS_THRESHOLD", 250),
  inputGain: positiveNumber("VOICE_INPUT_GAIN", 6),
  wakeBellPath:
    process.env.VOICE_WAKE_BELL_SOUND ??
    "/usr/share/sounds/freedesktop/stereo/bell.oga",
  openClawCommand,
  agentId: "infra-monitor",
  agentAliases: keyValueMap("VOICE_AGENT_ALIASES", DEFAULT_AGENT_ALIASES, /^[a-z0-9-]+$/),
  agentVoices: keyValueMap(
    "VOICE_AGENT_VOICES",
    DEFAULT_AGENT_VOICES,
    /^(?:pf_dora|pm_alex|pm_santa)$/,
  ),
  awayIdleMs: positiveNumber("VOICE_AWAY_IDLE_MINUTES", 10) * 60_000,
  duckRatio: ratio("VOICE_DUCK_RATIO", 0.3),
  telegramAccount: process.env.VOICE_TELEGRAM_ACCOUNT ?? "default",
  telegramTarget: process.env.VOICE_TELEGRAM_TARGET?.trim() || undefined,
  sessionKey:
    process.env.OPENCLAW_SESSION_KEY ??
    "agent:infra-monitor:explicit:openclaw-local-voice",
  commandWaitMs: 8_000,
  followUpWaitMs: 15_000,
  chatTimeoutMs: 90_000,
  chatPollIntervalMs: 100,
});
