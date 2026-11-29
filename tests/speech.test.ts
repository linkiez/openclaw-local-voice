import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { runLocalCommand, type VoiceState } from "../src/local-command-runner.js";
import { Speaker, splitSentences } from "../src/speech.js";
import { LocalVoiceInbox } from "../src/voice-inbox.js";

test("splits speech at sentence boundaries, merging short sentences", () => {
  assert.deepEqual(splitSentences("Tudo certo. O backup terminou."), [
    "Tudo certo. O backup terminou.",
  ]);
  const long = `${"a".repeat(100)}. ${"b".repeat(100)}.`;
  assert.deepEqual(splitSentences(long), [`${"a".repeat(100)}.`, `${"b".repeat(100)}.`]);
  const overlong = Array.from({ length: 80 }, () => "palavra").join(" ");
  const chunks = splitSentences(overlong);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => chunk.length <= 240));
  assert.equal(chunks.join(" "), overlong);
  assert.deepEqual(splitSentences("   "), []);
});

test("starts synthesizing the next chunk while the current one plays", async () => {
  const events: string[] = [];
  const speaker = new Speaker(
    {
      synthesize: async (text, speed, voice) => {
        events.push(`synth:${text.slice(0, 1)}:${speed}${voice ? `:${voice}` : ""}`);
        return { sampleRate: 24_000, pcm16: Buffer.from(text.slice(0, 2)) };
      },
    },
    {
      play: async (pcm16) => {
        events.push(`play:${pcm16.toString().slice(0, 1)}`);
      },
      duck: async () => {
        events.push("duck");
        return async () => {
          events.push("restore");
        };
      },
    },
  );
  speaker.setPace("slower");

  const spoken = await speaker.speak(`${"a".repeat(130)}. ${"b".repeat(130)}.`, {
    remember: true,
  });

  assert.equal(spoken, true);
  assert.deepEqual(events, [
    "synth:a:0.8",
    "duck",
    "synth:b:0.8",
    "play:a",
    "play:b",
    "restore",
  ]);
  assert.match(speaker.lastReply ?? "", /^a+/);
  assert.equal(await speaker.speak("***"), false);
  events.length = 0;
  await speaker.speak("Oi.", { voice: "pm_alex" });
  assert.deepEqual(events, ["synth:O:0.8:pm_alex", "duck", "play:O", "restore"]);
});

async function withInbox(
  action: (inbox: LocalVoiceInbox, clock: { now: number }) => Promise<void>,
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "openclaw-voice-proactive-"));
  const clock = { now: 1_800_000_000_000 };
  try {
    await action(new LocalVoiceInbox(directory, () => clock.now), clock);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("runs local commands against the queue, speaker, and quiet state", async () => {
  await withInbox(async (inbox, clock) => {
    const paces: string[] = [];
    const state: VoiceState = { quietUntil: 0 };
    const resets: string[] = [];
    let reachable = true;
    const context = {
      inbox,
      speaker: { lastReply: "Resposta anterior.", setPace: (pace: string) => paces.push(pace) },
      state,
      gateway: {
        resetConversation: async () => {
          resets.push("reset");
        },
        isReachable: async () => reachable,
      },
      now: () => clock.now,
    };

    assert.equal(await runLocalCommand({ type: "repeat" }, context), "Resposta anterior.");
    await runLocalCommand({ type: "slower" }, context);
    assert.deepEqual(paces, ["slower"]);
    assert.equal(
      await runLocalCommand({ type: "quiet", minutes: 90 }, context),
      "Certo, fico em silêncio por 1 hora e 30 minutos.",
    );
    assert.equal(state.quietUntil, clock.now + 5_400_000);
    await runLocalCommand({ type: "quietOff" }, context);
    assert.equal(state.quietUntil, 0);

    assert.equal(
      await runLocalCommand({ type: "listScheduled" }, context),
      "Não há alarmes nem lembretes agendados.",
    );
    await inbox.enqueue("Tirar o bolo do forno.", { delayMs: 600_000 });
    assert.equal(
      await runLocalCommand({ type: "listScheduled" }, context),
      "Há 1 agendamento. Em 10 minutos: Tirar o bolo do forno.",
    );
    assert.equal(
      await runLocalCommand({ type: "cancelScheduled" }, context),
      "Cancelei 1 agendamento.",
    );
    assert.equal(
      await runLocalCommand({ type: "cancelScheduled" }, context),
      "Não havia nada agendado.",
    );

    assert.equal(
      await runLocalCommand({ type: "newConversation" }, context),
      "Pronto, comecei uma conversa nova.",
    );
    assert.deepEqual(resets, ["reset"]);

    await inbox.enqueue("Mais tarde.", { delayMs: 600_000 });
    assert.equal(
      await runLocalCommand({ type: "status" }, context),
      "Gateway conectado. 1 agendamento. Não perturbe desligado.",
    );
    reachable = false;
    state.quietUntil = new Date(2026, 10, 25, 23, 30).getTime();
    assert.equal(
      await runLocalCommand({ type: "status" }, { ...context, now: () => new Date(2026, 10, 25, 22, 0).getTime() }),
      "Gateway sem conexão. 1 agendamento. Não perturbe ativo até 23:30.",
    );
  });
});
