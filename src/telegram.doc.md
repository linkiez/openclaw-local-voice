# Telegram

## Visão geral

Envia ao Telegram do usuário, pelo Gateway OpenClaw, os avisos que exigem
confirmação e não puderam ser ouvidos.

## Responsabilidades

- Montar `openclaw message send --channel telegram` sem shell.
- Validar conta e chat de destino antes de executar.
- Indicar quando a reserva está desativada (destino ausente).

## Entradas e saídas

- Entrada: texto e destino (`VOICE_TELEGRAM_ACCOUNT`, `VOICE_TELEGRAM_TARGET`).
- Saída: `true` quando enviado, `false` sem destino configurado.

## API / Assinatura

```ts
export function sendTelegram(text: string, destination: TelegramDestination, run?: CommandRunner): Promise<boolean>;
```

## Fluxo principal

Valida destino → executa a CLI OpenClaw com a conta e o chat → o Gateway entrega
pela conta Telegram configurada.

## Tratamento de erros e casos-limite

Chat não numérico ou conta inválida lançam erro. Falha da CLI propaga erro e a
mensagem volta para a fila. O chat ID fica só no arquivo de ambiente privado do
serviço.

## Exemplos

```ts
await sendTelegram("Alarme não confirmado.", { command: "openclaw", account: "default", target: process.env.VOICE_TELEGRAM_TARGET });
```

## Dependências e integrações

CLI `openclaw` com acesso ao Gateway; usa [`system-command.ts`](system-command.ts).
