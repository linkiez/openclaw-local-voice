# Gateway

## Visão geral

Adapta a CLI OpenClaw e mantém cada turno de voz na sessão persistente.

## Responsabilidades

- Chamar `openclaw gateway call` sem shell.
- Validar respostas JSON e extrair texto do histórico.
- Enviar a transcrição e aguardar a conclusão do `runId`.

## Entradas e saídas

- Entradas: comando transcrito, `sessionKey`, `agentId` e respostas Gateway.
- Saída: texto da resposta final do assistente.

## API / Assinatura

```ts
export function createGatewayCall(
  executable?: string,
  runCommand?: GatewayCommandRunner,
): GatewayCall;
export function askOpenClaw(
  command: string,
  gatewayCall: GatewayCall,
  sessionKey?: string,
  agentId?: string,
): Promise<string>;
```

## Fluxo principal

Lê histórico → rejeita sessão ocupada → restaura a sessão com `sessions.patch`
se o Gateway a arquivou por inatividade → envia `chat.send` com chave de
idempotência → consulta `chat.history` a cada 100 ms até a resposta final. Sem
substituições explícitas, usa o agente `infra-monitor` e a sessão persistente
`agent:infra-monitor:explicit:openclaw-local-voice`.

## Tratamento de erros e casos-limite

`resetOpenClawSession` reinicia a sessão de voz (`sessions.reset`) para "nova
conversa", e `isGatewayReachable` testa o Gateway com um histórico de uma
mensagem sem lançar erro.

Falhas da CLI incluem no erro o motivo informado pelo Gateway (até 200
caracteres), sem os parâmetros da chamada. Rejeita JSON incompleto, sessão
ativa, sessão arquivada sem `sessionId`, falta de `runId` ou timeout. A
transcrição não é incluída em logs.

## Exemplos

```ts
const response = await askOpenClaw(command, createGatewayCall());
```

## Dependências e integrações

Requer a CLI `openclaw` configurada para acessar o Gateway.
