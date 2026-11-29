# System Command

## Visão geral

Executa programas do sistema sem shell, com tempo limite e saída limitada.

## Responsabilidades

- Expor um contrato único (`CommandRunner`) injetável nos testes.
- Rejeitar com erro descritivo quando o programa falha ou excede o tempo.

## Entradas e saídas

- Entrada: executável, argumentos e tempo limite.
- Saída: saída padrão em texto.

## API / Assinatura

```ts
export type CommandRunner = (executable: string, args: string[], timeoutMs: number) => Promise<string>;
export const runCommand: CommandRunner;
```

## Fluxo principal

`execFile` → resolve com stdout ou rejeita com a causa original.

## Tratamento de erros e casos-limite

Saída acima de 256 KiB, tempo esgotado ou código diferente de zero rejeitam.

## Exemplos

```ts
const stdout = await runCommand("pactl", ["--format=json", "list", "sink-inputs"], 2_000);
```

## Dependências e integrações

Usado por [`presence.ts`](presence.ts), [`telegram.ts`](telegram.ts) e
[`ducking.ts`](ducking.ts).
