import { parseAckReply } from "./ack-reply.js";
import { nextOccurrence } from "./schedule.js";
import type { EnqueueOptions, VoiceInboxMessage } from "./voice-inbox.js";

const ACK_WAIT_MS = 8_000;
const REPEAT_DELAY_MS = 60_000;
const MAX_UNANSWERED_REPEATS = 2;
const MINUTE_MS = 60_000;

/** Whether the user can hear the voice assistant right now. */
export type Availability = "present" | "away" | "quiet";

/** Result of one delivery attempt. */
export type DeliveryOutcome = "none" | "held" | "delivered";

/** Collaborators needed to deliver one queued message. */
export interface ProactiveDelivery {
  /** Queue the message is claimed from. */
  inbox: {
    claimNext(): Promise<VoiceInboxMessage | null>;
    acknowledge(id: string): Promise<void>;
    release(id: string): Promise<void>;
    enqueue(text: string, options?: EnqueueOptions): Promise<string>;
  };
  /** Microphone paused while the assistant speaks. */
  microphone: { stop(): Promise<void>; start(): Promise<void> };
  /** Speaks one text in an agent's voice; resolves false when nothing was speakable. */
  speak(text: string, agentId?: string): Promise<boolean>;
  /** Plays the attention bell; failures must not stop delivery. */
  playBell(): Promise<void>;
  /** Captures and transcribes the user's reply; empty when none was heard. */
  listenForReply(timeoutMs: number): Promise<string>;
  /** Reports whether the user is present, away, or in quiet mode. */
  availability(): Promise<Availability>;
  /** Sends the message through another channel; resolves false when unavailable. */
  escalate(text: string): Promise<boolean>;
  /** Reports delivery progress without message content. */
  log(message: string): void;
  /** Clock, injectable for tests. */
  now?: () => number;
}

async function scheduleNextOccurrence(
  delivery: ProactiveDelivery,
  message: VoiceInboxMessage,
): Promise<void> {
  if (!message.repeat || message.attempt > 0) {
    return;
  }
  const now = (delivery.now ?? Date.now)();
  await delivery.inbox.enqueue(message.text, {
    deliverAt: nextOccurrence(
      message.repeat.clockTime,
      message.repeat.recurrence,
      now,
    ),
    requireAck: message.requireAck,
    repeat: message.repeat,
    ...(message.agentId ? { agentId: message.agentId } : {}),
  });
}

async function escalate(
  delivery: ProactiveDelivery,
  message: VoiceInboxMessage,
  reason: string,
): Promise<boolean> {
  const sent = await delivery.escalate(`🔔 Aviso de voz (${reason}): ${message.text}`);
  delivery.log(
    sent
      ? `Proactive message sent to Telegram (${reason})`
      : `Proactive message could not be sent to Telegram (${reason})`,
  );
  return sent;
}

async function speakAndConfirm(
  delivery: ProactiveDelivery,
  message: VoiceInboxMessage,
): Promise<void> {
  const { inbox, microphone } = delivery;
  const speak = async (text: string, bell: boolean) => {
    await microphone.stop();
    try {
      if (bell) {
        await delivery.playBell().catch(() => undefined);
      }
      return await delivery.speak(text, message.agentId);
    } finally {
      await microphone.start();
    }
  };

  const spoken = await speak(message.text, message.requireAck);
  delivery.log(
    spoken
      ? "Proactive local voice message played"
      : "Discarded a queued message without speakable text",
  );
  if (!spoken || !message.requireAck) {
    return;
  }
  const reply = parseAckReply(await delivery.listenForReply(ACK_WAIT_MS));
  if (reply.type === "snooze") {
    await inbox.enqueue(message.text, {
      delayMs: reply.minutes * MINUTE_MS,
      requireAck: true,
      ...(message.agentId ? { agentId: message.agentId } : {}),
    });
    await speak(
      reply.minutes === 1
        ? "Adiado por 1 minuto."
        : `Adiado por ${reply.minutes} minutos.`,
      false,
    );
  } else if (reply.type === "none") {
    if (message.attempt < MAX_UNANSWERED_REPEATS) {
      await inbox.enqueue(message.text, {
        delayMs: REPEAT_DELAY_MS,
        requireAck: true,
        attempt: message.attempt + 1,
        ...(message.agentId ? { agentId: message.agentId } : {}),
      });
      delivery.log("Proactive message was not acknowledged; it will repeat");
    } else {
      await escalate(delivery, message, "sem resposta");
    }
  }
}

/**
 * Delivers the next due message according to the user's availability.
 *
 * Present: speak it; messages with `requireAck` ring a bell and wait for "ok",
 * a snooze ("adia dez minutos"), or repeat after one minute, up to three
 * deliveries, then fall back to Telegram. Away or quiet: ordinary messages stay
 * queued; messages with `requireAck` go to Telegram. Recurring messages get
 * their next occurrence scheduled once delivered.
 *
 * @param delivery - Queue, audio devices, presence, and fallback channel.
 * @returns "none" when nothing was due, "held" when the message stays queued,
 * or "delivered".
 * @throws {Error} If delivery fails; the message is returned to the queue.
 */
export async function deliverNextQueuedMessage(
  delivery: ProactiveDelivery,
): Promise<DeliveryOutcome> {
  const { inbox } = delivery;
  const message = await inbox.claimNext();
  if (!message) {
    return "none";
  }

  try {
    const availability = await delivery.availability();
    if (availability !== "present") {
      const reason = availability === "quiet" ? "não perturbe" : "ausente";
      if (!message.requireAck || !(await escalate(delivery, message, reason))) {
        await inbox.release(message.id);
        return "held";
      }
    } else {
      await speakAndConfirm(delivery, message);
    }
    await scheduleNextOccurrence(delivery, message);
  } catch (error) {
    try {
      await inbox.release(message.id);
    } catch (releaseError) {
      throw new AggregateError(
        [error, releaseError],
        "Voice delivery failed and its queued message could not be restored",
      );
    }
    throw error;
  }
  await inbox.acknowledge(message.id);
  return "delivered";
}
