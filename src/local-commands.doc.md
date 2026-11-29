# Local Commands

## Visão geral

Reconhece e executa comandos curtos resolvidos no próprio node de voz, além de
interpretar durações, respostas de confirmação, escolha de agente e causas de
falha. Cobre `local-commands.ts`, `local-command-runner.ts`, `duration.ts`,
`ack-reply.ts`, `agent-routing.ts` e `diagnostics.ts`.

## Responsabilidades

- `parseLocalCommand`: repetir, ritmo da fala, não perturbe, listar e cancelar
  agendamentos, nova conversa e status. Só frases curtas e inteiras casam; o resto vai ao agente.
- `runLocalCommand`: aplica o comando e devolve a frase de resposta; "nova
  conversa" e "status" usam as operações de Gateway do contexto
  (`resetConversation`, `isReachable`).
- `parseDurationMinutes`: "meia hora", "uma hora e meia", "45 minutos".
- `parseAckReply`: confirmação, adiamento ou resposta não reconhecida.
- `parseAgentRoute`: "pergunta ao <alias> ..." → agente e pedido restante.
- `describeFailure`: erro → frase em português com a causa conhecida.

## Entradas e saídas

- Entrada: transcrição local sem a wake word; aliases de `config.ts`.
- Saída: comandos tipados, minutos, rota de agente ou texto a falar.

## API / Assinatura

```ts
export function parseLocalCommand(text: string): LocalCommand | null;
export function runLocalCommand(command: LocalCommand, context: LocalCommandContext): Promise<string>;
export function parseDurationMinutes(text: string): number | null;
export function parseAckReply(text: string): AckReply;
export function parseAgentRoute(text: string, aliases: Readonly<Record<string, string>>): AgentRoute | null;
export function describeFailure(error: unknown): string;
```

## Fluxo principal

Normaliza (minúsculas, sem acentos) → compara com padrões ancorados → devolve o
comando ou `null`.

## Tratamento de erros e casos-limite

Frases com mais de 10 palavras nunca são comando local. "Quais alarmes do
servidor dispararam?" e "cria um alarme" vão ao agente. Rota sem pedido após o
nome do agente é ignorada. Durações fora de 1 a 1.440 minutos são rejeitadas.

## Exemplos

```ts
parseLocalCommand("Silêncio por meia hora."); // { type: "quiet", minutes: 30 }
parseAgentRoute("Pergunta ao JCM se tem pedido novo.", { jcm: "jcm-owner" });
```

## Dependências e integrações

Usa `normalizeTokens` de `audio.ts`; o executor usa os contratos de
`voice-inbox.ts` e `speech.ts`.
