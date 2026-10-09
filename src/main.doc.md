# Main

## Visão geral

Coordena wake word, resposta falada, campainhas e seguimentos da conversa.

## Responsabilidades

- Manter a captura ativa enquanto aguarda a wake word.
- Suspender o microfone durante a fala e chamadas ao Gateway.
- Entregar mensagens proativas enfileiradas somente após silêncio sustentado.
- Aquecer o worker Kokoro em paralelo à inicialização do Whisper.
- Gerenciar sinais de parada e liberar Whisper, microfone e worker TTS.

## Entradas e saídas

- Entrada: microfone local, Gateway e worker Kokoro.
- Saída: áudio falado, transcrições enviadas ao Gateway e mensagens recebidas na
  fila local; nenhum áudio é salvo.

## API / Assinatura

```ts
export function main(): Promise<void>;
```

## Fluxo principal

Escuta wake word → toca campainha → captura o comando → consulta o Gateway →
fala a resposta → abre janela de seguimento de 15 segundos. Mensagens da fila
são faladas apenas no ciclo ocioso, depois de 2 segundos de silêncio.

## Tratamento de erros e casos-limite

Erros de captura descartam o trecho e reiniciam o stream. Falhas ao iniciar a
reprodução ou enviar áudio ao dispositivo são rejeitadas e registradas sem
conteúdo transcrito. Falhas ao falar uma mensagem proativa restauram o item à
fila e aguardam 30 segundos antes de tentar novamente.

## Exemplos

O serviço de usuário executa `dist/src/main.js` após a compilação.

## Dependências e integrações

Requer `parec`, `paplay`, Whisper local, worker Kokoro e CLI OpenClaw.
