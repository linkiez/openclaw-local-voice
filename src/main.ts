import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { parseAgentRoute } from "./agent-routing.js";
import { isEnglishWakeCandidate, stripWakePrefix } from "./audio.js";
import { captureUtterance, Microphone } from "./capture.js";
import { appConfig } from "./config.js";
import { describeFailure } from "./diagnostics.js";
import { duckOtherAudio } from "./ducking.js";
import {
  askOpenClaw,
  createGatewayCall,
  isGatewayReachable,
  resetOpenClawSession,
} from "./gateway.js";
import { loadWhisper, transcribe } from "./inference.js";
import { runLocalCommand, type VoiceState } from "./local-command-runner.js";
import { parseLocalCommand } from "./local-commands.js";
import { playLocalBell } from "./playback.js";
import { isUserPresent } from "./presence.js";
import { deliverNextQueuedMessage, type Availability } from "./proactive.js";
import { Speaker } from "./speech.js";
import { sendTelegram } from "./telegram.js";
import { KokoroWorkerClient } from "./tts-worker-client.js";
import { LocalVoiceInbox } from "./voice-inbox.js";

const MICROPHONE_NOTICE_FAILURES = 3;
const MAX_RESTART_DELAY_MS = 30_000;
const GATEWAY_CHECK_ATTEMPTS = 6;
const GATEWAY_CHECK_INTERVAL_MS = 10_000;
const HELD_MESSAGE_RETRY_MS = 15_000;

const logger = {
  info(message: string): void {
    console.error(`INFO ${message}`);
  },
  error(message: string, error?: unknown): void {
    console.error(`ERROR ${message}`);
    if (error instanceof Error) {
      console.error(error.message);
    }
  },
};

/** Devices and state shared by one running voice assistant. */
interface VoiceSession {
  microphone: Microphone;
  speaker: Speaker;
  inbox: LocalVoiceInbox;
  state: VoiceState;
}

/** Agent and session that answer the current conversation. */
interface AgentTarget {
  agentId: string;
  sessionKey: string;
}

async function playAudioCue(
  microphone: Microphone,
  cueName: string,
): Promise<void> {
  await microphone.stop();
  try {
    await playLocalBell();
  } catch (error) {
    logger.error(`${cueName} playback failed; continuing without audio cue`, error);
  } finally {
    await microphone.start();
  }
}

function voiceFor(agentId: string | undefined): string | undefined {
  return agentId === undefined ? undefined : appConfig.agentVoices[agentId];
}

function defaultTarget(): AgentTarget {
  return { agentId: appConfig.agentId, sessionKey: appConfig.sessionKey };
}

async function say(session: VoiceSession, text: string): Promise<boolean> {
  await session.microphone.stop();
  try {
    return await session.speaker.speak(text);
  } finally {
    await session.microphone.start();
  }
}

async function listen(
  session: VoiceSession,
  timeoutMs: number,
  cueName?: string,
): Promise<string> {
  if (cueName) {
    await playAudioCue(session.microphone, `${cueName} capture-start bell`);
  }
  const audio = await captureUtterance(session.microphone, timeoutMs);
  if (cueName) {
    await playAudioCue(session.microphone, `${cueName} capture-complete bell`);
  }
  return audio
    ? stripWakePrefix(await transcribe(await loadWhisper(), audio, "pt"))
    : "";
}

async function askAgent(
  session: VoiceSession,
  command: string,
  target: AgentTarget,
): Promise<boolean> {
  await session.microphone.stop();
  try {
    const response = await askOpenClaw(
      command,
      createGatewayCall(),
      target.sessionKey,
      target.agentId,
    );
    await session.speaker.speak(response, {
      remember: true,
      voice: voiceFor(target.agentId),
    });
    return true;
  } catch (error) {
    logger.error("Voice request failed; transcript and audio were not logged", error);
    try {
      await session.speaker.speak(describeFailure(error));
    } catch (speechError) {
      logger.error("Could not play the voice failure message", speechError);
    }
    return false;
  } finally {
    await session.microphone.start();
  }
}

async function respond(session: VoiceSession, firstCommand: string): Promise<void> {
  let command = firstCommand;
  let target = defaultTarget();
  while (command) {
    const localCommand = parseLocalCommand(command);
    if (localCommand) {
      logger.info("Local voice command handled without the Gateway");
      const current = target;
      const reply = await runLocalCommand(localCommand, {
        ...session,
        gateway: {
          resetConversation: () =>
            resetOpenClawSession(createGatewayCall(), current.sessionKey, current.agentId),
          isReachable: () => isGatewayReachable(createGatewayCall()),
        },
      });
      await say(session, reply);
      return;
    }

    const route = parseAgentRoute(command, appConfig.agentAliases);
    if (route) {
      command = route.command;
      target = {
        agentId: route.agentId,
        sessionKey: `agent:${route.agentId}:explicit:openclaw-local-voice`,
      };
      logger.info(`Voice request routed to agent ${route.agentId}`);
    }
    if (!(await askAgent(session, command, target))) {
      return;
    }

    logger.info(
      `Listening locally for a follow-up for up to ${
        appConfig.followUpWaitMs / 1_000
      } seconds`,
    );
    command = await listen(session, appConfig.followUpWaitMs, "Follow-up");
    logger.info(
      command
        ? "Follow-up command captured locally; transcript is not logged"
        : "No follow-up command recognized; waiting for wake phrase",
    );
  }
}

async function handleWake(session: VoiceSession, pcm: Buffer): Promise<void> {
  await playAudioCue(session.microphone, "Wake bell");
  let command = stripWakePrefix(
    await transcribe(await loadWhisper(), pcm, "pt"),
  );
  if (!command) {
    await say(session, "Estou ouvindo.");
    command = await listen(session, appConfig.commandWaitMs, "Command");
  }
  if (command) {
    await respond(session, command);
  } else {
    await say(session, "Não consegui entender. Pode repetir?");
  }
}

async function reportGatewayHealth(inbox: LocalVoiceInbox): Promise<void> {
  const gatewayCall = createGatewayCall();
  let failure: unknown;
  for (let attempt = 0; attempt < GATEWAY_CHECK_ATTEMPTS; attempt += 1) {
    try {
      await gatewayCall("chat.history", {
        sessionKey: appConfig.sessionKey,
        agentId: appConfig.agentId,
        limit: 1,
      });
      logger.info("OpenClaw Gateway is reachable");
      return;
    } catch (error) {
      failure = error;
      await delay(GATEWAY_CHECK_INTERVAL_MS);
    }
  }
  logger.error("OpenClaw Gateway is not usable", failure);
  await inbox.enqueue(`Atenção. ${describeFailure(failure)}`);
}

/**
 * Starts local wake-word listening and coordinates the voice conversation.
 *
 * @returns A promise that settles when startup or a fatal runtime error occurs.
 */
export async function main(): Promise<void> {
  const microphone = new Microphone();
  const ttsWorker = new KokoroWorkerClient();
  const session: VoiceSession = {
    microphone,
    speaker: new Speaker(ttsWorker, {
      duck: () => duckOtherAudio(appConfig.duckRatio),
    }),
    inbox: new LocalVoiceInbox(),
    state: { quietUntil: 0 },
  };
  let model: Awaited<ReturnType<typeof loadWhisper>> | undefined;
  let stopping = false;
  let nextInboxCheckAt = 0;
  let consecutiveFailures = 0;
  const stop = (): void => {
    stopping = true;
    void microphone.stop().catch((error: unknown) => {
      logger.error("Could not stop the microphone cleanly", error);
    });
  };
  const availability = async (): Promise<Availability> => {
    if (Date.now() < session.state.quietUntil) {
      return "quiet";
    }
    return (await isUserPresent(appConfig.awayIdleMs)) ? "present" : "away";
  };
  const deliverQueuedMessage = async (quietDurationMs: number): Promise<boolean> => {
    const now = Date.now();
    if (quietDurationMs < 2_000 || now < nextInboxCheckAt) {
      return false;
    }
    nextInboxCheckAt = now + 500;
    try {
      const outcome = await deliverNextQueuedMessage({
        inbox: session.inbox,
        microphone,
        speak: (text, agentId) =>
          session.speaker.speak(text, { voice: voiceFor(agentId) }),
        playBell: playLocalBell,
        listenForReply: (timeoutMs) => listen(session, timeoutMs),
        availability,
        escalate: (text) =>
          sendTelegram(text, {
            command: appConfig.openClawCommand,
            account: appConfig.telegramAccount,
            target: appConfig.telegramTarget,
          }),
        log: (message) => logger.info(message),
      });
      if (outcome === "held") {
        nextInboxCheckAt = Date.now() + HELD_MESSAGE_RETRY_MS;
      }
      return outcome === "delivered";
    } catch (error) {
      nextInboxCheckAt = Date.now() + 30_000;
      logger.error(
        "Could not play a queued local voice message; it remains queued",
        error,
      );
      return false;
    }
  };

  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    await session.inbox.recoverInterrupted();
    void ttsWorker.warmUp().then(
      () => logger.info("Local Kokoro TTS is ready"),
      (error: unknown) => logger.error("Local Kokoro TTS warm-up failed", error),
    );
    model = await loadWhisper();
    if (stopping) {
      return;
    }
    await microphone.start();
    logger.info(
      "Listening locally for OpenClaw; audio and recognized text are not logged or uploaded",
    );
    if (!appConfig.telegramTarget) {
      logger.info("Telegram fallback is disabled; VOICE_TELEGRAM_TARGET is not set");
    }
    void reportGatewayHealth(session.inbox).catch((error: unknown) => {
      logger.error("Could not report the Gateway health check", error);
    });
    while (!stopping) {
      try {
        const pcm = await captureUtterance(
          microphone,
          undefined,
          deliverQueuedMessage,
        );
        consecutiveFailures = 0;
        if (!pcm) {
          continue;
        }
        const englishText = await transcribe(model, pcm, "en");
        if (!isEnglishWakeCandidate(englishText)) {
          logger.info("Wake phrase not detected in captured audio");
          continue;
        }
        logger.info("OpenClaw wake phrase detected");
        await handleWake(session, pcm);
      } catch (error) {
        if (stopping) {
          break;
        }
        consecutiveFailures += 1;
        logger.error("Local voice recognition failed; audio was discarded", error);
        await microphone.stop();
        if (consecutiveFailures === MICROPHONE_NOTICE_FAILURES) {
          await session.speaker
            .speak("Atenção. O microfone parou de responder.")
            .catch((speechError: unknown) => {
              logger.error("Could not play the microphone failure notice", speechError);
            });
        }
        await delay(
          Math.min(MAX_RESTART_DELAY_MS, 500 * 2 ** (consecutiveFailures - 1)),
        );
        if (!stopping) {
          await microphone.start();
        }
      }
    }
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    await microphone.stop();
    await ttsWorker.close();
    await model?.dispose();
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error: unknown) => {
    logger.error("OpenClaw local voice assistant stopped", error);
    process.exitCode = 1;
  });
}
