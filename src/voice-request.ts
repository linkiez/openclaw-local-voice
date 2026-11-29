import { isRecurrence, nextOccurrence } from "./schedule.js";
import type { EnqueueOptions } from "./voice-inbox.js";

/** A validated request to queue one voice message. */
export interface VoiceQueueRequest {
  /** Text to speak. */
  text: string;
  /** Queue options derived from the request. */
  options: EnqueueOptions;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validates a JSON request from the Gateway plugin and turns it into queue
 * options. `at` ("HH:MM", local time) takes precedence over `delaySeconds`;
 * `repeat` requires `at`.
 *
 * @param value - Parsed JSON request.
 * @param now - Reference epoch milliseconds.
 * @returns Text and queue options.
 * @throws {Error} When a field has the wrong type or an invalid combination.
 * @example
 * ```typescript
 * parseVoiceQueueRequest({ text: "Bom dia!", at: "08:00", repeat: "weekdays" }, Date.now());
 * ```
 */
export function parseVoiceQueueRequest(
  value: unknown,
  now: number,
): VoiceQueueRequest {
  if (!isRecord(value) || typeof value.text !== "string") {
    throw new Error("Local voice queue request must include text");
  }
  const { delaySeconds = 0, requireAck = false, at, repeat, agentId } = value;
  if (typeof delaySeconds !== "number") {
    throw new Error("Local voice queue delay must be a number of seconds");
  }
  if (typeof requireAck !== "boolean") {
    throw new Error("Local voice queue requireAck must be a boolean");
  }
  if (at !== undefined && typeof at !== "string") {
    throw new Error("Local voice queue time must be an HH:MM string");
  }
  if (repeat !== undefined && !isRecurrence(repeat)) {
    throw new Error("Local voice queue repeat must be daily or weekdays");
  }
  if (repeat !== undefined && at === undefined) {
    throw new Error("Local voice queue repeat requires a time");
  }
  if (agentId !== undefined && typeof agentId !== "string") {
    throw new Error("Local voice queue agentId must be a string");
  }

  const options: EnqueueOptions = { requireAck };
  if (at !== undefined) {
    options.deliverAt = nextOccurrence(at, repeat, now);
    if (repeat !== undefined) {
      options.repeat = { recurrence: repeat, clockTime: at };
    }
  } else {
    options.delayMs = delaySeconds * 1_000;
  }
  if (agentId !== undefined) {
    options.agentId = agentId;
  }
  return { text: value.text, options };
}
