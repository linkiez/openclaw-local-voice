import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { runLocalCommand, type VoiceState } from "../src/local-command-runner.js";
import { deliverNextQueuedMessage } from "../src/proactive.js";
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
      synthesize: async (text, speed) => {
        events.push(`synth:${text.slice(0, 1)}:${speed}`);
        return { sampleRate: 24_000, pcm16: Buffer.from(text.slice(0, 2)) };
      },
    },
    async (pcm16) => {
      events.push(`play:${pcm16.toString().slice(0, 1)}`);
    },
  );
  speaker.setPace("slower");

  const spoken = await speaker.speak(`${"a".repeat(130)}. ${"b".repeat(130)}.`, true);

  assert.equal(spoken, true);
  assert.deepEqual(events, ["synth:a:0.8", "synth:b:0.8", "play:a", "play:b"]);
  assert.match(speaker.lastReply ?? "", /^a+/);
  assert.equal(await speaker.speak("***"), false);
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

function delivery(inbox: LocalVoiceInbox, replies: string[], spoken: string[]) {
  return {
    inbox,
    microphone: { stop: async () => undefined, start: async () => undefined },
    speak: async (text: string) => {
      spoken.push(text);
      return true;
    },
    playBell: async () => {
      spoken.push("<bell>");
    },
    listenForReply: async () => replies.shift() ?? "",
    log: () => undefined,
  };
}

test("speaks an ordinary message once without waiting for a reply", async () => {
  await withInbox(async (inbox) => {
    const spoken: string[] = [];
    await inbox.enqueue("Aviso.");

    assert.equal(await deliverNextQueuedMessage(delivery(inbox, [], spoken)), true);
    assert.deepEqual(spoken, ["Aviso."]);
    assert.equal(await deliverNextQueuedMessage(delivery(inbox, [], spoken)), false);
  });
});

test("ends an attention message when the user acknowledges it", async () => {
  await withInbox(async (inbox, clock) => {
    const spoken: string[] = [];
    await inbox.enqueue("Alarme.", { requireAck: true });

    await deliverNextQueuedMessage(delivery(inbox, ["Ok, obrigado."], spoken));

    assert.deepEqual(spoken, ["<bell>", "Alarme."]);
    clock.now += 3_600_000;
    assert.equal(await inbox.claimNext(), null);
  });
});

test("repeats an unanswered attention message twice and then gives up", async () => {
  await withInbox(async (inbox, clock) => {
    const spoken: string[] = [];
    await inbox.enqueue("Alarme.", { requireAck: true });

    for (let round = 0; round < 3; round += 1) {
      assert.equal(await deliverNextQueuedMessage(delivery(inbox, [], spoken)), true);
      assert.equal(await deliverNextQueuedMessage(delivery(inbox, [], spoken)), false);
      clock.now += 60_000;
    }

    assert.equal(spoken.filter((text) => text === "Alarme.").length, 3);
    assert.equal(await deliverNextQueuedMessage(delivery(inbox, [], spoken)), false);
  });
});

test("reschedules an attention message when the user snoozes it", async () => {
  await withInbox(async (inbox, clock) => {
    const spoken: string[] = [];
    await inbox.enqueue("Alarme.", { requireAck: true });

    await deliverNextQueuedMessage(delivery(inbox, ["Adia dez minutos."], spoken));

    assert.deepEqual(spoken, ["<bell>", "Alarme.", "Adiado por 10 minutos."]);
    assert.equal((await inbox.listScheduled())[0]?.deliverAt, clock.now + 600_000);
  });
});

test("returns a message to the queue when speaking fails", async () => {
  await withInbox(async (inbox) => {
    const id = await inbox.enqueue("Aviso.");
    const failing = {
      ...delivery(inbox, [], []),
      speak: async () => {
        throw new Error("playback failed");
      },
    };

    await assert.rejects(deliverNextQueuedMessage(failing), /playback failed/);
    assert.equal((await inbox.claimNext())?.id, id);
  });
});

test("runs local commands against the queue, speaker, and quiet state", async () => {
  await withInbox(async (inbox, clock) => {
    const paces: string[] = [];
    const state: VoiceState = { quietUntil: 0 };
    const context = {
      inbox,
      speaker: { lastReply: "Resposta anterior.", setPace: (pace: string) => paces.push(pace) },
      state,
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
  });
});
