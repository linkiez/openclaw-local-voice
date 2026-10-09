# Voice Inbox

## Visão geral

Mantém mensagens proativas em uma fila privada no disco local até sua reprodução.

## Responsabilidades

- Validar mensagens de até 1.000 caracteres e limitar a fila a 20 itens.
- Gravar cada item atomicamente com permissões restritas ao usuário.
- Reivindicar itens para reprodução, confirmar sucesso e restaurar falhas.
- Recuperar itens que ficaram em processamento após reinício.

## Entradas e saídas

- Entrada: texto enviado pelo Gateway ou pelo assistente de voz local.
- Saída: identificador de fila e mensagens reivindicadas para reprodução.

## API / Assinatura

```ts
export class LocalVoiceInbox {
  enqueue(text: string): Promise<string>;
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
  Agent->>Queue: enqueue(text)
  Voice->>Queue: claimNext()
  Voice->>Voice: speak after quiet listening period
  Voice->>Queue: acknowledge(id)
  Voice->>Queue: release(id) on playback failure
```

## Tratamento de erros e casos-limite

Mensagens vazias, acima do limite, IDs inválidos, payloads corrompidos e filas
cheias são rejeitados explicitamente. Uma falha de síntese ou reprodução mantém
o item disponível para nova tentativa.

## Exemplos

```ts
const inbox = new LocalVoiceInbox();
const id = await inbox.enqueue("Uma atualização importante.");
const message = await inbox.claimNext();
if (message?.id === id) {
  await inbox.acknowledge(id);
}
```

## Dependências e integrações

Usa `node:fs/promises`, `node:crypto` e o diretório
`~/.local/state/openclaw-local-voice/inbox`.
