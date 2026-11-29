# Speech

## Visão geral

Fala texto em blocos de frases, sintetizando o próximo bloco enquanto o atual
toca, para reduzir a espera até o primeiro áudio em respostas longas.

## Responsabilidades

- Dividir o texto em blocos de até 240 caracteres, juntando frases curtas.
- Encadear síntese e reprodução (`playback.ts`).
- Guardar a última resposta para o comando "repete".
- Aplicar o ritmo escolhido por voz: devagar (0,8), normal (0,95), rápido (1,1).
- Usar a voz pedida por fala (`voice`) e abaixar outros áudios durante a fala
  pelo gancho `duck`.

## Entradas e saídas

- Entrada: texto do agente ou aviso local; sintetizador (worker Kokoro).
- Saída: áudio no dispositivo padrão; `false` quando não há texto falável.

## API / Assinatura

```ts
export function splitSentences(text: string): string[];
export class Speaker {
  constructor(synthesizer: SpeechSynthesizer, hooks?: SpeakerHooks);
  readonly lastReply: string | undefined;
  setPace(pace: "slower" | "normal" | "faster"): void;
  speak(text: string, options?: { remember?: boolean; voice?: string }): Promise<boolean>;
}
```

## Fluxo principal

Limpa marcação → divide em blocos → sintetiza o bloco 1 → enquanto toca o bloco
N, sintetiza o N+1 → repete até o fim.

## Tratamento de erros e casos-limite

Falha de síntese ou reprodução interrompe a fala e é propagada; a síntese já
solicitada do bloco seguinte é descartada. O texto do Gateway chega inteiro (a
CLI não transmite parcial), então o ganho é no tempo de síntese, não no do
agente.

## Exemplos

```ts
const speaker = new Speaker(new KokoroWorkerClient());
await speaker.speak("Tudo certo. O backup terminou às três.", { remember: true });
```

## Dependências e integrações

Usa `audio.ts` (`spokenText`), `playback.ts` e o contrato de
`tts-worker-client.ts`.
