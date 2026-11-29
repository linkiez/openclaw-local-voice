import { LocalVoiceInbox } from "../src/voice-inbox.js";
import { parseVoiceQueueRequest } from "../src/voice-request.js";

const MAX_REQUEST_BYTES = 16 * 1024;

async function readRequest(): Promise<unknown> {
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
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error("Local voice queue request was not valid JSON");
  }
}

async function main(): Promise<void> {
  const inbox = new LocalVoiceInbox();
  const request = parseVoiceQueueRequest(await readRequest(), Date.now());
  const id = await inbox.enqueue(request.text, request.options);
  process.stdout.write(`${JSON.stringify({ id })}\n`);
}

main().catch((error: unknown) => {
  console.error(
    "Could not enqueue local voice message:",
    error instanceof Error ? error.message : "unknown error",
  );
  process.exitCode = 1;
});
