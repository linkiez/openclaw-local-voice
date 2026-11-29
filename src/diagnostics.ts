const MAX_CAUSE_DEPTH = 5;
const GENERIC_FAILURE = "Não consegui completar a solicitação agora.";
const KNOWN_FAILURES: ReadonlyArray<[RegExp, string]> = [
  [
    /token mismatch|unauthorized/i,
    "O gateway recusou a autenticação. O token de acesso precisa ser atualizado.",
  ],
  [/is archived|archived and did not/i, "A sessão de voz está arquivada no gateway."],
  [/already has an active run/i, "O agente ainda está ocupado com o pedido anterior."],
  [/did not finish before timeout/i, "O agente demorou demais para responder."],
  [
    /ECONNREFUSED|ECONNRESET|ETIMEDOUT|gateway closed|connect failed|gateway timeout/i,
    "Não consegui conectar ao gateway.",
  ],
  [/ENOENT/i, "O comando do OpenClaw não foi encontrado neste computador."],
];

/**
 * Turns a failed voice request into a short spoken explanation.
 *
 * @param error - Error thrown while handling the request, with optional causes.
 * @returns A Portuguese sentence naming the known cause, or a generic failure.
 * @example
 * ```typescript
 * describeFailure(new Error("unauthorized: gateway token mismatch"));
 * // "O gateway recusou a autenticação. O token de acesso precisa ser atualizado."
 * ```
 */
export function describeFailure(error: unknown): string {
  const messages: string[] = [];
  let current: unknown = error;
  for (
    let depth = 0;
    depth < MAX_CAUSE_DEPTH && current instanceof Error;
    depth += 1
  ) {
    messages.push(current.message);
    current = current.cause;
  }
  const details = messages.join("\n");
  return (
    KNOWN_FAILURES.find(([pattern]) => pattern.test(details))?.[1] ??
    GENERIC_FAILURE
  );
}
