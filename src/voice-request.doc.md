# Voice Request

## Visão geral

Valida o JSON recebido do plugin do Gateway e converte em opções da fila local.

## Responsabilidades

- Exigir `text` e validar `delaySeconds`, `requireAck`, `at`, `repeat` e `agentId`.
- Dar precedência a `at` sobre `delaySeconds` e exigir `at` quando há `repeat`.
- Calcular o instante de entrega com [`schedule.ts`](schedule.ts).

## Entradas e saídas

- Entrada: valor desconhecido vindo de `JSON.parse` e o instante atual.
- Saída: `{ text, options }` para `LocalVoiceInbox.enqueue`.

## API / Assinatura

```ts
export function parseVoiceQueueRequest(value: unknown, now: number): VoiceQueueRequest;
```

## Fluxo principal

```mermaid
flowchart TD
  A[JSON do plugin] --> B{Tipos válidos?}
  B -->|não| X[Erro]
  B -->|sim| C{at?}
  C -->|sim| D[deliverAt = nextOccurrence]
  C -->|não| E[delayMs = delaySeconds * 1000]
  D --> F[options]
  E --> F
```

## Tratamento de erros e casos-limite

Tipos errados, `repeat` sem `at`, horário fora do padrão e recorrência
desconhecida lançam erro antes de qualquer escrita na fila.

## Exemplos

```ts
parseVoiceQueueRequest({ text: "Bom dia", at: "08:00", repeat: "weekdays" }, Date.now());
```

## Dependências e integrações

Consumido por `tools/openclaw-voice-send.ts`, chamado via SSH pelo plugin
`gateway/local-voice-outbound`.
