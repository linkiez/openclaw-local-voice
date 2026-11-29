import { parseAckReply } from "./ack-reply.js";
import type { EnqueueOptions, VoiceInboxMessage } from "./voice-inbox.js";

const ACK_WAIT_MS = 8_000;
const REPEAT_DELAY_MS = 60_000;
const MAX_UNANSWERED_REPEATS = 2;
const MINUTE_MS = 60_000;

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
  /** Speaks one text; resolves false when nothing was speakable. */
  speak(text: string): Promise<boolean>;
  /** Plays the attention bell; failures must not stop delivery. */
  playBell(): Promise<void>;
  /** Captures and transcribes the user's reply; empty when none was heard. */
  listenForReply(timeoutMs: number): Promise<string>;
  /** Reports delivery progress without message content. */
  log(message: string): void;
}

/**
 * Speaks the next due message and, when it asks for acknowledgement, waits for
 * the user's reply: "ok" ends it, "adia dez minutos" reschedules it, and
 * silence repeats it one minute later, up to two more times.
 *
 * @param delivery - Queue, audio devices, and reply listener.
 * @returns False when no message was due.
 * @throws {Error} If delivery fails; the message is returned to the queue.
 */
export async function deliverNextQueuedMessage(
  delivery: ProactiveDelivery,
): Promise<boolean> {
  const { inbox, microphone } = delivery;
  const message = await inbox.claimNext();
  if (!message) {
    return false;
  }

  const speakWithMicrophonePaused = async (text: string, bell: boolean) => {
    await microphone.stop();
    try {
      if (bell) {
        await delivery.playBell().catch(() => undefined);
      }
      return await delivery.speak(text);
    } finally {
      await microphone.start();
    }
  };

  try {
    const spoken = await speakWithMicrophonePaused(
      message.text,
      message.requireAck,
    );
    delivery.log(
      spoken
        ? "Proactive local voice message played"
        : "Discarded a queued message without speakable text",
    );
    if (spoken && message.requireAck) {
      const reply = parseAckReply(await delivery.listenForReply(ACK_WAIT_MS));
      if (reply.type === "snooze") {
        await inbox.enqueue(message.text, {
          delayMs: reply.minutes * MINUTE_MS,
          requireAck: true,
        });
        await speakWithMicrophonePaused(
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
          });
          delivery.log("Proactive message was not acknowledged; it will repeat");
        } else {
          delivery.log("Proactive message was not acknowledged; giving up");
        }
      }
    }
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
  return true;
}
