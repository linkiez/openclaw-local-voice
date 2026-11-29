# Ducking

## Visão geral

Abaixa o volume das outras reproduções (música, vídeo) enquanto o assistente
fala e restaura depois.

## Responsabilidades

- Listar fluxos de reprodução com `pactl --format=json list sink-inputs`.
- Ignorar os fluxos do próprio assistente (`paplay`).
- Aplicar o multiplicador `VOICE_DUCK_RATIO` (padrão 0,3) e devolver a restauração.

## Entradas e saídas

- Entrada: multiplicador entre 0 e 1.
- Saída: função que restaura os volumes originais.

## API / Assinatura

```ts
export function duckOtherAudio(ratio: number, run?: CommandRunner): Promise<RestoreVolume>;
```

## Fluxo principal

Lista fluxos → reduz cada canal → (fala) → restaura os valores guardados.

## Tratamento de erros e casos-limite

Falhas são ignoradas: sem `pactl` ou com fluxos que terminam no meio, a fala
segue normalmente. Volumes acima de 150% são deixados intactos.

## Exemplos

```ts
const restore = await duckOtherAudio(0.3);
try { await speak(); } finally { await restore(); }
```

## Dependências e integrações

PipeWire/PulseAudio com `pactl` 16+; usado por [`speech.ts`](speech.ts).
