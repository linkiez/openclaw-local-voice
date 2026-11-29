# Presence

## Visão geral

Indica se o usuário está no computador, para segurar ou desviar avisos quando
não há ninguém para ouvir.

## Responsabilidades

- Consultar o bloqueio de tela (`org.gnome.ScreenSaver.GetActive`).
- Consultar o tempo ocioso de entrada (`org.gnome.Mutter.IdleMonitor`).
- Considerar ausente com tela bloqueada ou ociosidade acima do limite.

## Entradas e saídas

- Entrada: limite de ociosidade em ms (`VOICE_AWAY_IDLE_MINUTES`, padrão 10).
- Saída: `true` quando presente.

## API / Assinatura

```ts
export function isUserPresent(awayIdleMs: number, run?: CommandRunner): Promise<boolean>;
```

## Fluxo principal

`gdbus` tela bloqueada → ausente; senão ociosidade ≥ limite → ausente; senão
presente.

## Tratamento de erros e casos-limite

Qualquer falha de consulta (sem barramento de sessão, outro desktop) resulta em
presente, para o assistente continuar falando em vez de silenciar.

## Exemplos

```ts
const present = await isUserPresent(10 * 60_000);
```

## Dependências e integrações

Requer GNOME e `gdbus`; usa [`system-command.ts`](system-command.ts).
