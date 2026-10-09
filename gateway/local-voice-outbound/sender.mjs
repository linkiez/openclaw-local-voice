import { spawn } from "node:child_process";

const MAX_MESSAGE_LENGTH = 1_000;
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
 * @returns A function that queues one local voice message.
 */
export function createVoiceSender({
  target = process.env.OPENCLAW_VOICE_NODE ?? "linkiez@192.168.3.2",
  runCommand = runRemote,
} = {}) {
  return async (text, signal) => {
    validateTarget(target);
    if (typeof text !== "string" || !text.trim()) {
      throw new Error("Local voice message must not be empty");
    }
    if (text.trim().length > MAX_MESSAGE_LENGTH) {
      throw new Error("Local voice message exceeds 1000 characters");
    }
    const input = `${JSON.stringify({ text: text.trim() })}\n`;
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
