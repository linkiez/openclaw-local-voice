import { LocalVoiceInbox } from "../src/voice-inbox.js";

const MAX_REQUEST_BYTES = 16 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface VoiceQueueRequest {
  text: string;
  delaySeconds: number;
  requireAck: boolean;
}

async function readRequest(): Promise<VoiceQueueRequest> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_REQUEST_BYTES) {
      throw new Error("Local voice queue request exceeds the size limit");
    }
    chunks.push(buffer);
  }

  let value: unknown;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error("Local voice queue request was not valid JSON");
  }
  if (!isRecord(value) || typeof value.text !== "string") {
    throw new Error("Local voice queue request must include text");
  }
  const delaySeconds = value.delaySeconds ?? 0;
  if (typeof delaySeconds !== "number") {
    throw new Error("Local voice queue delay must be a number of seconds");
  }
  const requireAck = value.requireAck ?? false;
  if (typeof requireAck !== "boolean") {
    throw new Error("Local voice queue requireAck must be a boolean");
  }
  return { text: value.text, delaySeconds, requireAck };
}

async function main(): Promise<void> {
  const request = await readRequest();
  const id = await new LocalVoiceInbox().enqueue(request.text, {
    delayMs: request.delaySeconds * 1_000,
    requireAck: request.requireAck,
  });
  process.stdout.write(`${JSON.stringify({ id })}\n`);
}

main().catch((error: unknown) => {
  console.error(
    "Could not enqueue local voice message:",
    error instanceof Error ? error.message : "unknown error",
  );
  process.exitCode = 1;
});
