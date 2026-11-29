import { spawn } from "node:child_process";

const MAX_MESSAGE_LENGTH = 1_000;
const MAX_DELAY_SECONDS = 7 * 24 * 60 * 60;
const CLOCK_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const RECURRENCES = new Set(["daily", "weekdays"]);
const AGENT_ID_PATTERN = /^[a-z0-9-]{1,64}$/;
const MAX_OUTPUT_BYTES = 4_096;
const COMMAND_TIMEOUT_MS = 15_000;
const REMOTE_COMMAND =
  'exec "$HOME/.nvs/node/24.15.0/x64/bin/node" "$HOME/.local/share/openclaw-local-voice/dist/tools/openclaw-voice-send.js"';

function validateTarget(target) {
  if (
    typeof target !== "string" ||
    !/^[A-Za-z0-9_.@-]+$/.test(target) ||
    target.startsWith("-")
  ) {
    throw new Error("OPENCLAW_VOICE_NODE must be a fixed SSH target");
  }
}

function runRemote(target, input, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "/usr/bin/ssh",
      [
        "-T",
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=8",
        "-o",
        "StrictHostKeyChecking=yes",
        target,
        REMOTE_COMMAND,
      ],
      { stdio: ["pipe", "pipe", "ignore"] },
    );
    const stdout = [];
    let outputBytes = 0;
    let timedOut = false;
    let oversized = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, COMMAND_TIMEOUT_MS);
    const abort = () => child.kill("SIGTERM");
    signal?.addEventListener("abort", abort, { once: true });

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    };
    child.stdout.on("data", (chunk) => {
      outputBytes += chunk.length;
      if (outputBytes > MAX_OUTPUT_BYTES) {
        oversized = true;
        child.kill("SIGTERM");
        return;
      }
      stdout.push(chunk);
    });
    child.once("error", (error) => {
      cleanup();
      reject(new Error("Could not start the local voice SSH command", {
        cause: error,
      }));
    });
    child.once("close", (code) => {
      cleanup();
      if (signal?.aborted) {
        reject(new Error("Local voice request was cancelled"));
      } else if (timedOut) {
        reject(new Error("Local voice request timed out"));
      } else if (oversized) {
        reject(new Error("Local voice response exceeded the size limit"));
      } else if (code !== 0) {
        reject(new Error("Local voice node rejected the message"));
      } else {
        resolve(Buffer.concat(stdout).toString("utf8"));
      }
    });
    child.stdin.once("error", (error) => {
      child.kill("SIGTERM");
      reject(new Error("Could not send text to the local voice node", {
        cause: error,
      }));
    });
    if (signal?.aborted) {
      abort();
      reject(new Error("Local voice request was cancelled"));
      return;
    }
    child.stdin.end(input, "utf8");
  });
}

/**
 * Creates a bounded sender for the persistent queue on the voice node.
 *
 * @param options - SSH target and injectable process runner.
 * @returns A function that queues one local voice message. Its options may
 * hold the message for `delaySeconds` or until a local `at` time ("HH:MM"),
 * repeat it `daily` or on `weekdays`, make the node insist until the user
 * answers (`requireAck`), and name the calling `agentId` to pick its voice.
 */
export function createVoiceSender({
  target = process.env.OPENCLAW_VOICE_NODE ?? "linkiez@192.168.3.2",
  runCommand = runRemote,
} = {}) {
  return async (
    text,
    signal,
    { delaySeconds = 0, requireAck = false, at, repeat, agentId } = {},
  ) => {
    validateTarget(target);
    if (typeof text !== "string" || !text.trim()) {
      throw new Error("Local voice message must not be empty");
    }
    if (text.trim().length > MAX_MESSAGE_LENGTH) {
      throw new Error("Local voice message exceeds 1000 characters");
    }
    if (
      !Number.isInteger(delaySeconds) ||
      delaySeconds < 0 ||
      delaySeconds > MAX_DELAY_SECONDS
    ) {
      throw new Error("Local voice delay must be between 0 and 604800 seconds");
    }
    if (at !== undefined && (typeof at !== "string" || !CLOCK_PATTERN.test(at))) {
      throw new Error("Local voice time must use HH:MM");
    }
    if (repeat !== undefined && (!RECURRENCES.has(repeat) || at === undefined)) {
      throw new Error("Local voice repeat must be daily or weekdays with a time");
    }
    if (
      agentId !== undefined &&
      (typeof agentId !== "string" || !AGENT_ID_PATTERN.test(agentId))
    ) {
      throw new Error("Local voice agentId was invalid");
    }
    if (typeof requireAck !== "boolean") {
      throw new Error("Local voice requireAck must be a boolean");
    }
    const request = {
      text: text.trim(),
      ...(delaySeconds > 0 ? { delaySeconds } : {}),
      ...(requireAck ? { requireAck } : {}),
      ...(at !== undefined ? { at } : {}),
      ...(repeat !== undefined ? { repeat } : {}),
      ...(agentId !== undefined ? { agentId } : {}),
    };
    const input = `${JSON.stringify(request)}\n`;
    const output = await runCommand(target, input, signal);
    let acknowledgement;
    try {
      acknowledgement = JSON.parse(output);
    } catch (error) {
      throw new Error("Local voice node returned an invalid queue acknowledgement", {
        cause: error,
      });
    }
    if (
      typeof acknowledgement !== "object" ||
      acknowledgement === null ||
      typeof acknowledgement.id !== "string" ||
      !acknowledgement.id
    ) {
      throw new Error("Local voice node returned an invalid queue acknowledgement");
    }
    return acknowledgement.id;
  };
}
