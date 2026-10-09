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
        "Queue a short spoken message on the user's local voice assistant without requiring a wake word. The message waits until the microphone has been idle for two seconds and never interrupts an active voice turn.",
      promptSnippet:
        "Speak a short proactive message through the user's local voice assistant.",
      promptGuidelines: [
        "Use for explicit spoken-message requests or genuinely time-sensitive information; do not duplicate an ordinary chat reply.",
        "The local assistant queues speech until its microphone is idle and does not interrupt an active voice conversation.",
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
        },
        required: ["text"],
        additionalProperties: false,
      },
      async execute(_toolCallId, params, signal) {
        const id = await sendVoiceMessage(params.text, signal);
        return {
          content: [
            {
              type: "text",
              text: `Mensagem enfileirada para a voz local (${id}).`,
            },
          ],
        };
      },
    });
  },
};
