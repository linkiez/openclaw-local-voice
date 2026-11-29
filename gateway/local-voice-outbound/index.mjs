import { createVoiceSender } from "./sender.mjs";

const TOOL_NAME = "speak_to_local_voice";

/**
 * Builds the speak tool for one agent turn; the host-provided tool context
 * names the calling agent so the voice node can answer in that agent's voice.
 *
 * @param sendVoiceMessage - Sender bound to the voice node.
 * @param toolContext - Runtime tool context from OpenClaw.
 * @returns The concrete agent tool.
 */
function createSpeakTool(sendVoiceMessage, toolContext) {
  const agentId =
    typeof toolContext?.agentId === "string" ? toolContext.agentId : undefined;
  return {
    name: TOOL_NAME,
    label: "Speak through local voice",
    description:
      "Queue a short spoken message on the user's local voice assistant without requiring a wake word. The message waits until the microphone has been idle for two seconds and never interrupts an active voice turn. Use delaySeconds for a relative alarm or timer, or at (local HH:MM, 24-hour) for a clock time, optionally with repeat daily or weekdays. The voice node keeps scheduled messages and speaks them when due, even after this session has ended.",
    promptSnippet:
      "Speak a short proactive message through the user's local voice assistant.",
    promptGuidelines: [
      "Use for explicit spoken-message requests or genuinely time-sensitive information; do not duplicate an ordinary chat reply.",
      "The local assistant queues speech until its microphone is idle and does not interrupt an active voice conversation.",
      "For an alarm, timer, or reminder up to 7 days ahead, call this tool once now with delaySeconds or at and the text to speak when it is due; do not wait or keep the session open.",
      "For recurring reminders such as every day or every weekday at a time, set at and repeat once; the node schedules each next occurrence itself.",
      "Set requireAck for alarms and urgent alerts the user must not miss: the node rings a bell, repeats the message every minute up to three times until the user answers, lets the user snooze it by voice, and falls back to Telegram when the user is away or does not answer.",
    ],
    parameters: {
      type: "object",
      properties: {
        text: {
          type: "string",
          minLength: 1,
          maxLength: 1_000,
          description: "The exact short message to speak to the user.",
        },
        delaySeconds: {
          type: "integer",
          minimum: 0,
          maximum: 604_800,
          description:
            "Seconds to wait before speaking. Omit to speak as soon as the microphone is idle.",
        },
        at: {
          type: "string",
          pattern: "^([01]\\d|2[0-3]):[0-5]\\d$",
          description:
            "Local 24-hour clock time (HH:MM) to speak at; the next occurrence is used. Overrides delaySeconds.",
        },
        repeat: {
          type: "string",
          enum: ["daily", "weekdays"],
          description: "Repeat at the same time every day or every weekday. Requires at.",
        },
        requireAck: {
          type: "boolean",
          description:
            "Ring a bell and repeat the message until the user acknowledges or snoozes it.",
        },
      },
      required: ["text"],
      additionalProperties: false,
    },
    async execute(_toolCallId, params, signal) {
      const id = await sendVoiceMessage(params.text, signal, {
        delaySeconds: params.delaySeconds ?? 0,
        requireAck: params.requireAck ?? false,
        at: params.at,
        repeat: params.repeat,
        agentId,
      });
      const when = params.at
        ? `para ${params.at}${params.repeat ? ` (${params.repeat === "daily" ? "todo dia" : "dias úteis"})` : ""}`
        : params.delaySeconds
          ? `para daqui a ${params.delaySeconds} segundos`
          : "para agora";
      return {
        content: [
          { type: "text", text: `Mensagem agendada na voz local ${when} (${id}).` },
        ],
      };
    },
  };
}

export default {
  id: "local-voice-outbound",
  name: "Local Voice Outbound",
  description: "Queues agent-initiated speech on the paired local voice node.",
  register(api) {
    const sendVoiceMessage = createVoiceSender({
      target:
        api.pluginConfig?.target ??
        process.env.OPENCLAW_VOICE_NODE ??
        "linkiez@192.168.3.2",
    });

    api.registerTool(
      (toolContext) => createSpeakTool(sendVoiceMessage, toolContext),
      { name: TOOL_NAME },
    );
  },
};
