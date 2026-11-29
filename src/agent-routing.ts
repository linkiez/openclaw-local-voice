import { normalizeTokens } from "./audio.js";

/** A voice request addressed to a specific OpenClaw agent. */
export interface AgentRoute {
  /** Agent that should answer. */
  agentId: string;
  /** Request text without the routing prefix. */
  command: string;
}

const ROUTE_PREFIX =
  /^\s*(?:pergunt[ae]|fal[ae]|diga|diz|pe[cç]a|pede|chama)\s+(?:para\s+[oa]|com\s+[oa]|pro|pra|ao|à|para|com|a|o)\s+(?:agente\s+)?/iu;

/**
 * Detects requests such as "pergunta ao segurança se houve alertas".
 *
 * @param text - Transcribed command without the wake phrase.
 * @param aliases - Spoken alias to agent ID map.
 * @returns The target agent and remaining request, or null for the default agent.
 * @example
 * ```typescript
 * parseAgentRoute("Pergunta ao JCM se tem pedido novo.", { jcm: "jcm-owner" });
 * // { agentId: "jcm-owner", command: "se tem pedido novo." }
 * ```
 */
export function parseAgentRoute(
  text: string,
  aliases: Readonly<Record<string, string>>,
): AgentRoute | null {
  const prefix = ROUTE_PREFIX.exec(text);
  if (!prefix) {
    return null;
  }
  const rest = text.slice(prefix[0].length);
  const words = [...rest.matchAll(/[\p{L}\p{N}]+/gu)];
  const tokens = words.map((word) => normalizeTokens(word[0])[0] ?? "");
  const candidates = Object.entries(aliases)
    .map(([alias, agentId]) => ({ aliasTokens: normalizeTokens(alias), agentId }))
    .filter(({ aliasTokens }) => aliasTokens.length > 0)
    .sort((left, right) => right.aliasTokens.length - left.aliasTokens.length);

  for (const { aliasTokens, agentId } of candidates) {
    if (!aliasTokens.every((token, index) => tokens[index] === token)) {
      continue;
    }
    const lastWord = words[aliasTokens.length - 1];
    if (!lastWord || lastWord.index === undefined) {
      continue;
    }
    const command = rest
      .slice(lastWord.index + lastWord[0].length)
      .replace(/^[\s,.;:!?—-]+/, "")
      .trim();
    return command ? { agentId, command } : null;
  }
  return null;
}
