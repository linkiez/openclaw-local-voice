# Proactive

## Visão geral

Entrega a próxima mensagem vencida da fila local e conduz a confirmação das que
exigem atenção do usuário.

## Responsabilidades

- Pausar o microfone enquanto fala e retomá-lo em seguida.
- Tocar a campainha antes de mensagens com `requireAck`.
- Ouvir a resposta por 8 segundos e interpretá-la (`ack-reply.ts`).
- Reagendar em caso de adiamento ou silêncio e devolver a mensagem à fila se a
  entrega falhar.

## Entradas e saídas

- Entrada: fila (`voice-inbox.ts`), microfone, fala, campainha e escuta.
- Saída: `true` quando uma mensagem foi tratada, `false` quando nada venceu.

## API / Assinatura

```ts
export function deliverNextQueuedMessage(
  delivery: ProactiveDelivery,
): Promise<boolean>;
```

## Fluxo principal

Reivindica a mensagem → (campainha) → fala → se `requireAck`: "ok" encerra;
"adia dez minutos" reagenda com o prazo dito (5 minutos se não disser);
silêncio repete após 1 minuto, até 3 entregas no total → confirma na fila.

## Tratamento de erros e casos-limite

Qualquer falha devolve a mensagem à fila e é propagada. A nova entrega é
enfileirada antes de confirmar a atual, para que nada se perca. Falha da
campainha não impede a fala.

## Exemplos

```ts
await deliverNextQueuedMessage({ inbox, microphone, speak, playBell, listenForReply, log });
```

## Dependências e integrações

Usa `ack-reply.ts` e os contratos de `voice-inbox.ts`.
