import type { LocalCommand } from "./local-commands.js";
import type { ScheduledVoiceMessage } from "./voice-inbox.js";

const MAX_LISTED_MESSAGES = 5;
const MINUTE_MS = 60_000;

/** Mutable voice-node state changed by local commands. */
export interface VoiceState {
  /** Epoch milliseconds until which proactive messages are held. */
  quietUntil: number;
}

/** Collaborators a local command may read or change. */
export interface LocalCommandContext {
  /** Scheduled-message queue. */
  inbox: {
    listScheduled(): Promise<ScheduledVoiceMessage[]>;
    cancelScheduled(): Promise<number>;
  };
  /** Speech settings and the last repeatable reply. */
  speaker: {
    readonly lastReply: string | undefined;
    setPace(pace: "slower" | "normal" | "faster"): void;
  };
  /** Do-not-disturb state. */
  state: VoiceState;
  /** Gateway operations used by "nova conversa" and "status". */
  gateway: {
    resetConversation(): Promise<void>;
    isReachable(): Promise<boolean>;
  };
  /** Clock, injectable for tests. */
  now?: () => number;
}

function clockTime(epochMs: number): string {
  const date = new Date(epochMs);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function spokenDuration(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const parts: string[] = [];
  if (hours > 0) {
    parts.push(hours === 1 ? "1 hora" : `${hours} horas`);
  }
  if (minutes > 0 || hours === 0) {
    parts.push(minutes === 1 ? "1 minuto" : `${minutes} minutos`);
  }
  return parts.join(" e ");
}

/**
 * Executes a local command and returns the sentence to speak back.
 *
 * @param command - Command recognized by `parseLocalCommand`.
 * @param context - Queue, speaker, state, and clock.
 * @returns The Portuguese reply to speak.
 * @example
 * ```typescript
 * await runLocalCommand({ type: "quiet", minutes: 30 }, context);
 * // "Certo, fico em silêncio por 30 minutos."
 * ```
 */
export async function runLocalCommand(
  command: LocalCommand,
  context: LocalCommandContext,
): Promise<string> {
  const now = (context.now ?? Date.now)();
  switch (command.type) {
    case "repeat":
      return context.speaker.lastReply ?? "Ainda não tenho nada para repetir.";
    case "slower":
      context.speaker.setPace("slower");
      return "Certo, vou falar mais devagar.";
    case "faster":
      context.speaker.setPace("faster");
      return "Certo, vou falar mais rápido.";
    case "normalSpeed":
      context.speaker.setPace("normal");
      return "Voltei à velocidade normal.";
    case "quiet":
      context.state.quietUntil = now + command.minutes * MINUTE_MS;
      return `Certo, fico em silêncio por ${spokenDuration(command.minutes)}.`;
    case "quietOff":
      context.state.quietUntil = 0;
      return "Certo, voltei a avisar.";
    case "cancelScheduled": {
      const cancelled = await context.inbox.cancelScheduled();
      if (cancelled === 0) {
        return "Não havia nada agendado.";
      }
      return cancelled === 1
        ? "Cancelei 1 agendamento."
        : `Cancelei ${cancelled} agendamentos.`;
    }
    case "newConversation":
      await context.gateway.resetConversation();
      return "Pronto, comecei uma conversa nova.";
    case "status": {
      const [reachable, scheduled] = await Promise.all([
        context.gateway.isReachable(),
        context.inbox.listScheduled(),
      ]);
      const gateway = reachable ? "Gateway conectado." : "Gateway sem conexão.";
      const queue =
        scheduled.length === 1 ? "1 agendamento." : `${scheduled.length} agendamentos.`;
      const quiet =
        context.state.quietUntil > now
          ? `Não perturbe ativo até ${clockTime(context.state.quietUntil)}.`
          : "Não perturbe desligado.";
      return `${gateway} ${queue} ${quiet}`;
    }
    case "listScheduled": {
      const scheduled = await context.inbox.listScheduled();
      if (scheduled.length === 0) {
        return "Não há alarmes nem lembretes agendados.";
      }
      const items = scheduled.slice(0, MAX_LISTED_MESSAGES).map((message) => {
        const minutes = Math.max(1, Math.ceil((message.deliverAt - now) / MINUTE_MS));
        return `Em ${spokenDuration(minutes)}: ${message.text}`;
      });
      const count =
        scheduled.length === 1
          ? "Há 1 agendamento."
          : `Há ${scheduled.length} agendamentos.`;
      return [count, ...items].join(" ");
    }
  }
}
