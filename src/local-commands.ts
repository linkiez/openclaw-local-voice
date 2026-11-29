import { normalizeTokens } from "./audio.js";
import { parseDurationMinutes } from "./duration.js";

/** A spoken command the voice node handles without calling the Gateway. */
export type LocalCommand =
  | { type: "repeat" }
  | { type: "slower" }
  | { type: "faster" }
  | { type: "normalSpeed" }
  | { type: "quiet"; minutes: number }
  | { type: "quietOff" }
  | { type: "listScheduled" }
  | { type: "cancelScheduled" }
  | { type: "newConversation" }
  | { type: "status" };

const MAX_COMMAND_TOKENS = 10;
const DEFAULT_QUIET_MINUTES = 60;
const SCHEDULED_NOUN = "(?:alarmes?|lembretes?|timers?|agendamentos?)";
const POLITE = "(?: por favor)?";

const SIMPLE_COMMANDS: ReadonlyArray<[RegExp, LocalCommand]> = [
  [
    new RegExp(`^(?:pode )?(?:repete|repita|repetir)(?: isso| de novo| a resposta)*${POLITE}$`),
    { type: "repeat" },
  ],
  [
    new RegExp(`^(?:fala |fale |pode falar )?mais devagar${POLITE}$`),
    { type: "slower" },
  ],
  [
    new RegExp(`^(?:fala |fale |pode falar )?mais (?:rapido|depressa)${POLITE}$`),
    { type: "faster" },
  ],
  [
    /^(?:fala |fale |volta |volte )?(?:na |a |para a |pra )?velocidade normal$/,
    { type: "normalSpeed" },
  ],
  [
    /^(?:pode falar|fim do silencio|(?:desativa|desativar|cancela|cancelar) (?:o )?(?:modo )?(?:nao perturbe|silencio))$/,
    { type: "quietOff" },
  ],
  [
    new RegExp(
      `^(?:quais|quantos|lista|liste|listar|tem|tenho)(?: sao)?(?: os| meus| algum| alguns)* ${SCHEDULED_NOUN}(?: agendados?| ativos?| pendentes?| programados?| eu tenho| tenho)*$`,
    ),
    { type: "listScheduled" },
  ],
  [
    new RegExp(
      `^(?:cancela|cancele|cancelar|apaga|apague|remove|remova)(?: o| os| meu| meus| todos)* ${SCHEDULED_NOUN}$`,
    ),
    { type: "cancelScheduled" },
  ],
  [
    /^(?:(?:comeca|comece|inicia|inicie|abre|abra) )?(?:uma )?(?:nova conversa|conversa nova)$|^(?:esquece|esqueca|limpa|limpe|reinicia|reinicie) (?:a |essa |esta )?conversa$|^comeca do zero$/,
    { type: "newConversation" },
  ],
  [
    /^(?:status|estado|diagnostico)(?: da voz| do assistente| do sistema)?$|^como (?:voce )?esta (?:funcionando|o assistente)$/,
    { type: "status" },
  ],
];
const QUIET_PATTERN =
  /^(?:nao (?:me )?perturbe|nao me chame|(?:fica |fique )?em silencio|modo silencio|silencio)\b/;

/**
 * Recognizes short commands that are answered locally, without the agent.
 *
 * Only whole, short utterances match, so ordinary requests that merely mention
 * an alarm or silence still reach the agent.
 *
 * @param text - Transcribed command without the wake phrase.
 * @returns The local command, or null when the agent should handle the text.
 * @example
 * ```typescript
 * parseLocalCommand("Silêncio por meia hora."); // { type: "quiet", minutes: 30 }
 * ```
 */
export function parseLocalCommand(text: string): LocalCommand | null {
  const tokens = normalizeTokens(text);
  if (tokens.length === 0 || tokens.length > MAX_COMMAND_TOKENS) {
    return null;
  }
  const normalized = tokens.join(" ");
  for (const [pattern, command] of SIMPLE_COMMANDS) {
    if (pattern.test(normalized)) {
      return command;
    }
  }
  if (QUIET_PATTERN.test(normalized)) {
    return {
      type: "quiet",
      minutes: parseDurationMinutes(text) ?? DEFAULT_QUIET_MINUTES,
    };
  }
  return null;
}
