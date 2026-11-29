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

import { isRecurrence, parseClockTime, type Recurrence } from "./schedule.js";

const MAX_MESSAGE_LENGTH = 1_000;
const MAX_QUEUED_MESSAGES = 20;
const TIMESTAMP_DIGITS = 13;
/** Longest delay accepted for a scheduled voice message (7 days). */
export const MAX_DELAY_MS = 7 * 24 * 60 * 60 * 1_000;
const MESSAGE_ID_PATTERN = /^\d{13}-[0-9a-f-]{36}$/;
const AGENT_ID_PATTERN = /^[a-z0-9-]{1,64}$/;

const MAX_ATTEMPT = 100;

/** One proactive message claimed from the local voice queue. */
export interface VoiceInboxMessage {
  /** Queue identifier, prefixed with the delivery time. */
  id: string;
  /** Text to speak. */
  text: string;
  /** Epoch milliseconds when the message was queued. */
  createdAt: number;
  /** Whether the assistant must repeat it until the user answers. */
  requireAck: boolean;
  /** Number of earlier deliveries that went unanswered. */
  attempt: number;
  /** Recurrence and its local "HH:MM" time, when the message repeats. */
  repeat?: { recurrence: Recurrence; clockTime: string };
  /** Agent that queued the message, used to pick its voice. */
  agentId?: string;
}

/** Delivery options for a queued voice message. */
export interface EnqueueOptions {
  /** Milliseconds to wait before the message may be spoken. */
  delayMs?: number;
  /** Absolute epoch milliseconds when the message becomes due; overrides delayMs. */
  deliverAt?: number;
  /** Recurrence to schedule again after each delivery. */
  repeat?: { recurrence: Recurrence; clockTime: string };
  /** Agent that queued the message. */
  agentId?: string;
  /** Repeat the message until the user answers it. */
  requireAck?: boolean;
  /** Number of earlier unanswered deliveries of the same message. */
  attempt?: number;
}

/** A queued message that is not due yet. */
export interface ScheduledVoiceMessage {
  /** Queue identifier. */
  id: string;
  /** Text that will be spoken. */
  text: string;
  /** Epoch milliseconds when the message becomes due. */
  deliverAt: number;
  /** Recurrence, when the message repeats. */
  recurrence?: Recurrence;
}

function isRepeat(value: unknown): value is VoiceInboxMessage["repeat"] {
  return (
    typeof value === "object" &&
    value !== null &&
    "recurrence" in value &&
    isRecurrence(value.recurrence) &&
    "clockTime" in value &&
    typeof value.clockTime === "string" &&
    parseClockTime(value.clockTime) !== null
  );
}

function deliveryTime(id: string): number {
  return Number(id.slice(0, TIMESTAMP_DIGITS));
}

function isMissingFileError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

function isStoredMessage(
  value: unknown,
  expectedId: string,
): value is Pick<VoiceInboxMessage, "id" | "text" | "createdAt"> &
  Partial<VoiceInboxMessage> {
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
    Number.isFinite(value.createdAt) &&
    (!("requireAck" in value) || typeof value.requireAck === "boolean") &&
    (!("attempt" in value) ||
      (Number.isInteger(value.attempt) &&
        (value.attempt as number) >= 0 &&
        (value.attempt as number) <= MAX_ATTEMPT)) &&
    (!("repeat" in value) || isRepeat(value.repeat)) &&
    (!("agentId" in value) ||
      (typeof value.agentId === "string" && AGENT_ID_PATTERN.test(value.agentId)))
  );
}

/**
 * Stores proactive messages locally until the voice assistant speaks them.
 *
 * Each identifier starts with the delivery time, so the sorted queue is ordered
 * by when a message becomes due and scheduled messages survive restarts.
 */
export class LocalVoiceInbox {
  readonly directory: string;
  private readonly pendingDirectory: string;
  private readonly processingDirectory: string;
  private readonly now: () => number;

  /**
   * Creates a queue rooted in the user's private application state directory.
   *
   * @param directory - Optional directory override for isolated tests.
   * @param now - Optional clock override for deterministic tests.
   */
  constructor(
    directory = join(
      homedir(),
      ".local/state/openclaw-local-voice/inbox",
    ),
    now: () => number = Date.now,
  ) {
    this.directory = directory;
    this.now = now;
    this.pendingDirectory = join(directory, "pending");
    this.processingDirectory = join(directory, "processing");
  }

  /**
   * Adds one bounded message to the persistent FIFO queue.
   *
   * @param text - Message to speak locally.
   * @param options - Delay, acknowledgement request, and attempt count.
   * @returns The queued message identifier.
   * @throws {Error} When the message is empty or too long, the delay is not a
   * whole number of milliseconds up to 24 hours, the attempt count is invalid,
   * or the queue is full.
   * @example
   * ```typescript
   * await inbox.enqueue("Seu alarme de dez minutos tocou.", {
   *   delayMs: 600_000,
   *   requireAck: true,
   * });
   * ```
   */
  async enqueue(text: string, options: EnqueueOptions = {}): Promise<string> {
    const { delayMs = 0, requireAck = false, attempt = 0, repeat, agentId } =
      options;
    const trimmedText = text.trim();
    if (!trimmedText) {
      throw new Error("Voice message must not be empty");
    }
    if (trimmedText.length > MAX_MESSAGE_LENGTH) {
      throw new Error("Voice message exceeds 1000 characters");
    }
    if (!Number.isInteger(delayMs) || delayMs < 0 || delayMs > MAX_DELAY_MS) {
      throw new Error("Voice message delay must be between 0 and 7 days");
    }
    const createdAt = this.now();
    const dueAt = options.deliverAt ?? createdAt + delayMs;
    if (
      !Number.isInteger(dueAt) ||
      dueAt < createdAt - MAX_DELAY_MS ||
      dueAt > createdAt + MAX_DELAY_MS
    ) {
      throw new Error("Voice message delivery time must be within 7 days");
    }
    if (repeat !== undefined && !isRepeat(repeat)) {
      throw new Error("Voice message recurrence was invalid");
    }
    if (agentId !== undefined && !AGENT_ID_PATTERN.test(agentId)) {
      throw new Error("Voice message agent ID was invalid");
    }
    if (!Number.isInteger(attempt) || attempt < 0 || attempt > MAX_ATTEMPT) {
      throw new Error("Voice message attempt count was invalid");
    }

    await this.ensureDirectories();
    const messageCount =
      (await this.listMessages(this.pendingDirectory)).length +
      (await this.listMessages(this.processingDirectory)).length;
    if (messageCount >= MAX_QUEUED_MESSAGES) {
      throw new Error("Local voice message queue is full");
    }

    const deliverAt = dueAt
      .toString()
      .padStart(TIMESTAMP_DIGITS, "0");
    const id = `${deliverAt}-${randomUUID()}`;
    const message: VoiceInboxMessage = {
      id,
      text: trimmedText,
      createdAt,
      requireAck,
      attempt,
      ...(repeat ? { repeat } : {}),
      ...(agentId ? { agentId } : {}),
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
   * Atomically claims the earliest due message for one playback attempt.
   *
   * @returns The claimed message, or null when no message is due yet.
   */
  async claimNext(): Promise<VoiceInboxMessage | null> {
    await this.ensureDirectories();
    const filenames = (await this.listMessages(this.pendingDirectory)).sort();
    for (const filename of filenames) {
      const id = filename.slice(0, -".json".length);
      if (!MESSAGE_ID_PATTERN.test(id)) {
        throw new Error("Local voice pending queue contains an invalid filename");
      }
      if (deliveryTime(id) > this.now()) {
        return null;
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
        if (!isStoredMessage(message, id)) {
          throw new Error("Local voice queue message was invalid");
        }
        return {
          id: message.id,
          text: message.text,
          createdAt: message.createdAt,
          requireAck: message.requireAck ?? false,
          attempt: message.attempt ?? 0,
          ...(message.repeat ? { repeat: message.repeat } : {}),
          ...(message.agentId ? { agentId: message.agentId } : {}),
        };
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

  /**
   * Lists pending messages that are not due yet, earliest first.
   *
   * @returns Scheduled messages with their delivery times.
   */
  async listScheduled(): Promise<ScheduledVoiceMessage[]> {
    const scheduled: ScheduledVoiceMessage[] = [];
    for (const filename of await this.scheduledFilenames()) {
      const id = filename.slice(0, -".json".length);
      let message: unknown;
      try {
        message = JSON.parse(
          await readFile(join(this.pendingDirectory, filename), "utf8"),
        );
      } catch (error) {
        if (isMissingFileError(error)) {
          continue;
        }
        throw new Error("Local voice queue message could not be read", {
          cause: error,
        });
      }
      if (!isStoredMessage(message, id)) {
        throw new Error("Local voice queue message was invalid");
      }
      scheduled.push({
        id,
        text: message.text,
        deliverAt: deliveryTime(id),
        ...(message.repeat ? { recurrence: message.repeat.recurrence } : {}),
      });
    }
    return scheduled;
  }

  /**
   * Removes every pending message that is not due yet.
   *
   * @returns Number of cancelled messages.
   */
  async cancelScheduled(): Promise<number> {
    const filenames = await this.scheduledFilenames();
    for (const filename of filenames) {
      await rm(join(this.pendingDirectory, filename), { force: true });
    }
    return filenames.length;
  }

  private async scheduledFilenames(): Promise<string[]> {
    const now = this.now();
    return (await this.listMessages(this.pendingDirectory))
      .filter((filename) => {
        const id = filename.slice(0, -".json".length);
        return MESSAGE_ID_PATTERN.test(id) && deliveryTime(id) > now;
      })
      .sort();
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
