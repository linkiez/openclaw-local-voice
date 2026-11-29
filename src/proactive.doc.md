# Proactive

## Visão geral

Entrega a próxima mensagem vencida da fila local conforme a disponibilidade do
usuário e conduz a confirmação das que exigem atenção.

## Responsabilidades

- Falar a mensagem na voz do agente que a enfileirou, com o microfone pausado.
- Tocar a campainha antes de mensagens com `requireAck`.
- Ouvir a resposta por 8 segundos e interpretá-la (`ack-reply.ts`).
- Reagendar em caso de adiamento ou silêncio e enviar ao Telegram após a
  terceira entrega sem resposta.
- Segurar mensagens comuns com o usuário ausente ou em não perturbe; enviar ao
  Telegram as que exigem confirmação.
- Agendar a próxima ocorrência de mensagens recorrentes.

## Entradas e saídas

- Entrada: fila, microfone, fala, campainha, escuta, disponibilidade
  (`present`/`away`/`quiet`) e canal de reserva.
- Saída: `none` (nada venceu), `held` (continua na fila) ou `delivered`.

## API / Assinatura

```ts
export type Availability = "present" | "away" | "quiet";
export type DeliveryOutcome = "none" | "held" | "delivered";
export function deliverNextQueuedMessage(delivery: ProactiveDelivery): Promise<DeliveryOutcome>;
```

## Fluxo principal

```mermaid
flowchart TD
  A[Reivindica mensagem vencida] --> B{Disponibilidade}
  B -->|ausente ou não perturbe| C{requireAck?}
  C -->|não| H[Devolve à fila: held]
  C -->|sim| T{Telegram enviado?}
  T -->|não| H
  T -->|sim| R
  B -->|presente| S[Campainha se requireAck, fala]
  S --> Q{requireAck?}
  Q -->|não| R[Agenda próxima ocorrência se recorrente]
  Q -->|sim| L[Ouve 8 s]
  L -->|ok| R
  L -->|adia N min| A2[Reenfileira em N min] --> R
  L -->|silêncio| N{3ª entrega?}
  N -->|não| A3[Reenfileira em 1 min] --> R
  N -->|sim| T2[Telegram] --> R
  R --> D[Confirma na fila: delivered]
```

## Tratamento de erros e casos-limite

Qualquer falha devolve a mensagem à fila e é propagada. Novas entregas e
recorrências são enfileiradas antes de confirmar a atual, para que nada se
perca. A recorrência é agendada uma única vez, na primeira entrega. Falha da
campainha não impede a fala.

## Exemplos

```ts
const outcome = await deliverNextQueuedMessage({
  inbox, microphone, speak, playBell, listenForReply, availability, escalate, log,
});
```

## Dependências e integrações

Usa [`ack-reply.ts`](ack-reply.ts), [`schedule.ts`](schedule.ts) e os contratos
de [`voice-inbox.ts`](voice-inbox.ts); o envio ao Telegram vem de
[`telegram.ts`](telegram.ts) pelo `main.ts`.
