import { createVoiceSender } from "./sender.mjs";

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

    api.registerTool({
      name: "speak_to_local_voice",
      label: "Speak through local voice",
      description:
        "Queue a short spoken message on the user's local voice assistant without requiring a wake word. The message waits until the microphone has been idle for two seconds and never interrupts an active voice turn. Set delaySeconds to schedule an alarm, timer, or reminder: the voice node keeps it and speaks it when due, even after this session has ended.",
      promptSnippet:
        "Speak a short proactive message through the user's local voice assistant.",
      promptGuidelines: [
        "Use for explicit spoken-message requests or genuinely time-sensitive information; do not duplicate an ordinary chat reply.",
        "The local assistant queues speech until its microphone is idle and does not interrupt an active voice conversation.",
        "For an alarm, timer, or reminder up to 24 hours ahead, call this tool once now with delaySeconds and the text to speak when it is due; do not wait or keep the session open.",
        "Set requireAck for alarms and urgent alerts the user must not miss: the node rings a bell, repeats the message every minute up to three times until the user answers, and lets the user snooze it by voice.",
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
            maximum: 86_400,
            description:
              "Seconds to wait before speaking. Omit to speak as soon as the microphone is idle.",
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
        const delaySeconds = params.delaySeconds ?? 0;
        const id = await sendVoiceMessage(params.text, signal, {
          delaySeconds,
          requireAck: params.requireAck ?? false,
        });
        return {
          content: [
            {
              type: "text",
              text:
                delaySeconds > 0
                  ? `Mensagem agendada na voz local para daqui a ${delaySeconds} segundos (${id}).`
                  : `Mensagem enfileirada para a voz local (${id}).`,
            },
          ],
        };
      },
    });
  },
};
