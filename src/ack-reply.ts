import { normalizeTokens } from "./audio.js";
import { parseDurationMinutes } from "./duration.js";

/** How the user answered a message that asked for acknowledgement. */
export type AckReply =
  | { type: "ack" }
  | { type: "snooze"; minutes: number }
  | { type: "none" };

const DEFAULT_SNOOZE_MINUTES = 5;
const SNOOZE_PATTERN =
  /\b(?:adia|adie|adiar|soneca|depois|daqui a|me lembr[ae]|lembr[ae] de novo)\b/;
const ACK_PATTERN =
  /\b(?:ok|okay|ta bom|tudo bem|entendi|entendido|obrigad[oa]|valeu|pode parar|para|pare|certo|beleza|recebido|ciente|ja vi|ja sei)\b/;

/**
 * Interprets the reply spoken after an attention-demanding message.
 *
 * @param text - Transcribed reply.
 * @returns Acknowledgement, a snooze with its duration, or no recognized reply.
 * @example
 * ```typescript
 * parseAckReply("Adia dez minutos."); // { type: "snooze", minutes: 10 }
 * ```
 */
export function parseAckReply(text: string): AckReply {
  const normalized = normalizeTokens(text).join(" ");
  if (SNOOZE_PATTERN.test(normalized)) {
    return {
      type: "snooze",
      minutes: parseDurationMinutes(text) ?? DEFAULT_SNOOZE_MINUTES,
    };
  }
  return ACK_PATTERN.test(normalized) ? { type: "ack" } : { type: "none" };
}
