import { randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const MAX_MESSAGE_LENGTH = 1_000;
const MAX_QUEUED_MESSAGES = 20;
const MESSAGE_ID_PATTERN = /^\d{13}-[0-9a-f-]{36}$/;

interface VoiceInboxMessage {
  id: string;
  text: string;
  createdAt: number;
}

function isMissingFileError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

function isVoiceInboxMessage(
  value: unknown,
  expectedId: string,
): value is VoiceInboxMessage {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    value.id === expectedId &&
    "text" in value &&
    typeof value.text === "string" &&
    value.text.trim().length > 0 &&
    value.text.length <= MAX_MESSAGE_LENGTH &&
    "createdAt" in value &&
    typeof value.createdAt === "number" &&
    Number.isFinite(value.createdAt)
  );
}

/**
 * Stores proactive messages locally until the voice assistant speaks them.
 */
export class LocalVoiceInbox {
  readonly directory: string;
  private readonly pendingDirectory: string;
  private readonly processingDirectory: string;

  /**
   * Creates a queue rooted in the user's private application state directory.
   *
   * @param directory - Optional directory override for isolated tests.
   */
  constructor(
    directory = join(
      homedir(),
      ".local/state/openclaw-local-voice/inbox",
    ),
  ) {
    this.directory = directory;
    this.pendingDirectory = join(directory, "pending");
    this.processingDirectory = join(directory, "processing");
  }

  /**
   * Adds one bounded message to the persistent FIFO queue.
   *
   * @param text - Message to speak locally.
   * @returns The queued message identifier.
   * @throws {Error} When the message is empty, too long, or the queue is full.
   */
  async enqueue(text: string): Promise<string> {
    const trimmedText = text.trim();
    if (!trimmedText) {
      throw new Error("Voice message must not be empty");
    }
    if (trimmedText.length > MAX_MESSAGE_LENGTH) {
      throw new Error("Voice message exceeds 1000 characters");
    }

    await this.ensureDirectories();
    const messageCount =
      (await this.listMessages(this.pendingDirectory)).length +
      (await this.listMessages(this.processingDirectory)).length;
    if (messageCount >= MAX_QUEUED_MESSAGES) {
      throw new Error("Local voice message queue is full");
    }

    const id = `${Date.now().toString().padStart(13, "0")}-${randomUUID()}`;
    const message: VoiceInboxMessage = {
      id,
      text: trimmedText,
      createdAt: Date.now(),
    };
    const temporaryPath = join(this.pendingDirectory, `.${id}.tmp`);
    const pendingPath = join(this.pendingDirectory, `${id}.json`);

    try {
      await writeFile(temporaryPath, JSON.stringify(message), {
        flag: "wx",
        mode: 0o600,
      });
      await rename(temporaryPath, pendingPath);
    } finally {
      await rm(temporaryPath, { force: true });
    }
    return id;
  }

  /**
   * Restores messages claimed by a previous process that stopped unexpectedly.
   */
  async recoverInterrupted(): Promise<void> {
    await this.ensureDirectories();
    const filenames = await this.listMessages(this.processingDirectory);
    for (const filename of filenames) {
      const id = filename.slice(0, -".json".length);
      if (!MESSAGE_ID_PATTERN.test(id)) {
        throw new Error("Local voice processing queue contains an invalid filename");
      }
      await rename(
        join(this.processingDirectory, filename),
        join(this.pendingDirectory, filename),
      );
    }
  }

  /**
   * Atomically claims the oldest pending message for one playback attempt.
   *
   * @returns The claimed message, or null when the queue is empty.
   */
  async claimNext(): Promise<VoiceInboxMessage | null> {
    await this.ensureDirectories();
    const filenames = (await this.listMessages(this.pendingDirectory)).sort();
    for (const filename of filenames) {
      const id = filename.slice(0, -".json".length);
      if (!MESSAGE_ID_PATTERN.test(id)) {
        throw new Error("Local voice pending queue contains an invalid filename");
      }
      try {
        await rename(
          join(this.pendingDirectory, filename),
          join(this.processingDirectory, filename),
        );
      } catch (error) {
        if (isMissingFileError(error)) {
          continue;
        }
        throw error;
      }

      try {
        const payload = await readFile(
          join(this.processingDirectory, filename),
          "utf8",
        );
        let message: unknown;
        try {
          message = JSON.parse(payload);
        } catch (error) {
          throw new Error("Local voice queue message was not valid JSON", {
            cause: error,
          });
        }
        if (!isVoiceInboxMessage(message, id)) {
          throw new Error("Local voice queue message was invalid");
        }
        return message;
      } catch (error) {
        try {
          await this.release(id);
        } catch (releaseError) {
          throw new AggregateError(
            [error, releaseError],
            "Could not read or restore a local voice queue message",
          );
        }
        throw error;
      }
    }
    return null;
  }

  /**
   * Removes a message after successful playback.
   *
   * @param id - Identifier returned by `claimNext`.
   */
  async acknowledge(id: string): Promise<void> {
    this.validateId(id);
    await rm(join(this.processingDirectory, `${id}.json`));
  }

  /**
   * Returns an unspoken message to the pending queue for a later retry.
   *
   * @param id - Identifier returned by `claimNext`.
   */
  async release(id: string): Promise<void> {
    this.validateId(id);
    await rename(
      join(this.processingDirectory, `${id}.json`),
      join(this.pendingDirectory, `${id}.json`),
    );
  }

  private async ensureDirectories(): Promise<void> {
    await mkdir(this.pendingDirectory, { recursive: true, mode: 0o700 });
    await mkdir(this.processingDirectory, { recursive: true, mode: 0o700 });
  }

  private async listMessages(directory: string): Promise<string[]> {
    try {
      return (await readdir(directory)).filter((filename) =>
        filename.endsWith(".json"),
      );
    } catch (error) {
      if (isMissingFileError(error)) {
        return [];
      }
      throw error;
    }
  }

  private validateId(id: string): void {
    if (!MESSAGE_ID_PATTERN.test(id)) {
      throw new Error("Local voice message identifier was invalid");
    }
  }
}
