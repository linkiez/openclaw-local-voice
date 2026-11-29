# Voice Inbox

## Visão geral

Mantém mensagens proativas em uma fila privada no disco local até sua reprodução.

## Responsabilidades

- Validar mensagens de até 1.000 caracteres e limitar a fila a 20 itens.
- Reter mensagens agendadas (alarmes, lembretes) por até 7 dias, por atraso ou
  instante absoluto (`deliverAt`), sem depender de sessão aberta do agente.
- Guardar a recorrência (`repeat`: diária ou dias úteis, com horário `HH:MM`) e o
  agente de origem (`agentId`), usado para escolher a voz.
- Guardar se a mensagem exige confirmação (`requireAck`) e quantas entregas
  ficaram sem resposta (`attempt`).
- Listar e cancelar mensagens ainda não vencidas.
- Gravar cada item atomicamente com permissões restritas ao usuário.
- Reivindicar itens para reprodução, confirmar sucesso e restaurar falhas.
- Recuperar itens que ficaram em processamento após reinício.

## Entradas e saídas

- Entrada: texto e atraso opcional enviados pelo Gateway ou pelo assistente de
  voz local.
- Saída: identificador de fila e mensagens reivindicadas para reprodução.

## API / Assinatura

```ts
export class LocalVoiceInbox {
  enqueue(text: string, options?: EnqueueOptions): Promise<string>;
  listScheduled(): Promise<ScheduledVoiceMessage[]>;
  cancelScheduled(): Promise<number>;
  recoverInterrupted(): Promise<void>;
  claimNext(): Promise<VoiceInboxMessage | null>;
  acknowledge(id: string): Promise<void>;
  release(id: string): Promise<void>;
}
```

## Fluxo principal

```mermaid
sequenceDiagram
  participant Agent as Gateway agent
  participant Queue as LocalVoiceInbox
  participant Voice as Local voice service
  Agent->>Queue: enqueue(text, { delayMs, requireAck })
  Voice->>Queue: claimNext() (null until due)
  Voice->>Voice: speak after quiet listening period
  Voice->>Queue: acknowledge(id)
  Voice->>Queue: release(id) on playback failure
```

## Tratamento de erros e casos-limite

O identificador começa com o instante de entrega, então a fila ordenada segue a
ordem de vencimento e o agendamento sobrevive a reinícios do serviço. Uma
mensagem que venceu com o serviço parado é falada assim que ele volta.

Mensagens vazias, acima do limite, atrasos negativos, fracionários ou acima de
7 dias, recorrência ou agente inválidos, IDs inválidos, payloads corrompidos e
filas cheias são rejeitados explicitamente. Uma falha de síntese ou reprodução mantém
o item disponível para nova tentativa.

## Exemplos

```ts
const inbox = new LocalVoiceInbox();
const id = await inbox.enqueue("Uma atualização importante.");
await inbox.enqueue("Seu alarme de dez minutos tocou.", {
  delayMs: 600_000,
  requireAck: true,
});
const message = await inbox.claimNext();
if (message?.id === id) {
  await inbox.acknowledge(id);
}
```

## Dependências e integrações

Usa `node:fs/promises`, `node:crypto` e o diretório
`~/.local/state/openclaw-local-voice/inbox`.
