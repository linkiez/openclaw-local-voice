# Main

## Visão geral

Coordena wake word, resposta falada por frases, campainhas, seguimentos da
conversa, comandos locais, escolha de agente e mensagens proativas.

## Responsabilidades

- Manter a captura ativa enquanto aguarda a wake word.
- Suspender o microfone durante a fala e chamadas ao Gateway.
- Resolver comandos locais (`local-commands.ts`) sem chamar o Gateway.
- Direcionar o pedido ao agente citado na fala (`agent-routing.ts`).
- Entregar mensagens da fila após silêncio sustentado, fora do não perturbe, e
  conduzir a confirmação das que a exigem (`proactive.ts`).
- Explicar em voz a causa de falhas conhecidas (`diagnostics.ts`) e avisar
  quando o Gateway ou o microfone deixam de responder.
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

```mermaid
flowchart TD
  A[Escuta ociosa] -->|fala| B{Wake word?}
  A -->|2 s de silêncio| P[Entrega mensagem da fila]
  P -->|requireAck| Q[Campainha, fala e espera resposta]
  Q -->|ok| A
  Q -->|adia N minutos| A
  Q -->|sem resposta| R[Repete em 1 min, até 3 vezes]
  R --> A
  B -->|não| A
  B -->|sim| C[Campainha e comando]
  C --> D{Comando local?}
  D -->|sim| E[Executa e responde] --> A
  D -->|não| F{Cita um agente?}
  F -->|sim| G[Agente citado]
  F -->|não| H[infra-monitor]
  G --> I[Gateway, fala por frases]
  H --> I
  I --> J[Janela de seguimento de 15 s]
  J -->|novo comando| D
  J -->|silêncio| A
```

Comandos locais: "repete", "mais devagar", "mais rápido", "velocidade normal",
"silêncio por uma hora" / "não perturbe", "pode falar", "quais alarmes eu
tenho", "cancela os alarmes", "nova conversa" (reinicia a sessão do agente
atual no Gateway) e "status da voz" (Gateway, agendamentos e não perturbe). O
não perturbe vale até o prazo ou até reiniciar o serviço; ele e a ausência do
usuário (tela bloqueada ou 10 minutos sem uso, `presence.ts`) retêm as mensagens
comuns e desviam ao Telegram as que exigem confirmação.

Cada agente pode falar com uma voz própria (`VOICE_AGENT_VOICES`, padrão
`security-expert=pm_alex`), nas respostas e nos avisos que ele enfileira. Outras
reproduções de áudio são abaixadas durante a fala (`ducking.ts`).

Escolha de agente: "pergunta ao jcm ...", "fala com o segurança ...". O agente
citado atende também os seguimentos da mesma conversa, em sessão própria
`agent:<id>:explicit:openclaw-local-voice`.

## Tratamento de erros e casos-limite

Erros de captura descartam o trecho e reiniciam o stream com espera crescente
(até 30 s); na terceira falha seguida o serviço avisa em voz que o microfone
parou. Falhas do Gateway são faladas com a causa quando conhecida (token
recusado, sem conexão, agente ocupado, tempo esgotado). Na inicialização o
Gateway é testado por até um minuto; se continuar inacessível, um aviso entra na
fila. Falhas ao falar uma mensagem proativa a devolvem à fila e aguardam 30
segundos. Nenhuma transcrição é registrada em log.

Interrupção da fala por voz (barge-in) não é suportada: sem cancelamento de eco
o alto-falante chega ao microfone no mesmo nível da voz.

## Exemplos

```bash
npm run build
npm start
```

## Dependências e integrações

Requer `parec`, `paplay`, Whisper local, worker Kokoro e CLI OpenClaw.
