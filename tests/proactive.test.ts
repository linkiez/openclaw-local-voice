import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { deliverNextQueuedMessage, type Availability } from "../src/proactive.js";
import { LocalVoiceInbox } from "../src/voice-inbox.js";

async function withInbox(
  action: (inbox: LocalVoiceInbox, clock: { now: number }) => Promise<void>,
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "openclaw-voice-proactive-"));
  const clock = { now: new Date(2026, 10, 25, 10, 0).getTime() };
  try {
    await action(new LocalVoiceInbox(directory, () => clock.now), clock);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

interface Recorder {
  spoken: string[];
  escalated: string[];
}

function delivery(
  inbox: LocalVoiceInbox,
  clock: { now: number },
  replies: string[],
  recorder: Recorder,
  availability: Availability = "present",
  telegramAvailable = true,
) {
  return {
    inbox,
    microphone: { stop: async () => undefined, start: async () => undefined },
    speak: async (text: string, agentId?: string) => {
      recorder.spoken.push(agentId ? `${agentId}:${text}` : text);
      return true;
    },
    playBell: async () => {
      recorder.spoken.push("<bell>");
    },
    listenForReply: async () => replies.shift() ?? "",
    availability: async () => availability,
    escalate: async (text: string) => {
      if (telegramAvailable) {
        recorder.escalated.push(text);
      }
      return telegramAvailable;
    },
    log: () => undefined,
    now: () => clock.now,
  };
}

const recorder = (): Recorder => ({ spoken: [], escalated: [] });

test("speaks an ordinary message once in the agent's voice", async () => {
  await withInbox(async (inbox, clock) => {
    const record = recorder();
    await inbox.enqueue("Aviso.", { agentId: "main" });

    assert.equal(await deliverNextQueuedMessage(delivery(inbox, clock, [], record)), "delivered");
    assert.deepEqual(record.spoken, ["main:Aviso."]);
    assert.equal(await deliverNextQueuedMessage(delivery(inbox, clock, [], record)), "none");
  });
});

test("ends an attention message when the user acknowledges it", async () => {
  await withInbox(async (inbox, clock) => {
    const record = recorder();
    await inbox.enqueue("Alarme.", { requireAck: true });

    await deliverNextQueuedMessage(delivery(inbox, clock, ["Ok, obrigado."], record));

    assert.deepEqual(record.spoken, ["<bell>", "Alarme."]);
    assert.deepEqual(record.escalated, []);
    clock.now += 3_600_000;
    assert.equal(await inbox.claimNext(), null);
  });
});

test("repeats an unanswered attention message, then falls back to Telegram", async () => {
  await withInbox(async (inbox, clock) => {
    const record = recorder();
    await inbox.enqueue("Alarme.", { requireAck: true });

    for (let round = 0; round < 3; round += 1) {
      assert.equal(await deliverNextQueuedMessage(delivery(inbox, clock, [], record)), "delivered");
      assert.equal(await deliverNextQueuedMessage(delivery(inbox, clock, [], record)), "none");
      clock.now += 60_000;
    }

    assert.equal(record.spoken.filter((text) => text === "Alarme.").length, 3);
    assert.equal(record.escalated.length, 1);
    assert.match(record.escalated[0] ?? "", /Alarme\./);
  });
});

test("reschedules an attention message when the user snoozes it", async () => {
  await withInbox(async (inbox, clock) => {
    const record = recorder();
    await inbox.enqueue("Alarme.", { requireAck: true });

    await deliverNextQueuedMessage(delivery(inbox, clock, ["Adia dez minutos."], record));

    assert.deepEqual(record.spoken, ["<bell>", "Alarme.", "Adiado por 10 minutos."]);
    assert.equal((await inbox.listScheduled())[0]?.deliverAt, clock.now + 600_000);
  });
});

test("holds ordinary messages while the user is away or in quiet mode", async () => {
  await withInbox(async (inbox, clock) => {
    const record = recorder();
    const id = await inbox.enqueue("Aviso.");

    for (const availability of ["away", "quiet"] as const) {
      assert.equal(
        await deliverNextQueuedMessage(delivery(inbox, clock, [], record, availability)),
        "held",
      );
    }
    assert.deepEqual(record, { spoken: [], escalated: [] });
    assert.equal((await inbox.claimNext())?.id, id);
  });
});

test("sends attention messages to Telegram while the user is away", async () => {
  await withInbox(async (inbox, clock) => {
    const record = recorder();
    await inbox.enqueue("Alarme.", { requireAck: true });

    assert.equal(
      await deliverNextQueuedMessage(delivery(inbox, clock, [], record, "away")),
      "delivered",
    );
    assert.deepEqual(record.spoken, []);
    assert.equal(record.escalated.length, 1);
    assert.equal(await inbox.claimNext(), null);
  });
});

test("keeps an attention message queued when away and Telegram is unavailable", async () => {
  await withInbox(async (inbox, clock) => {
    const record = recorder();
    const id = await inbox.enqueue("Alarme.", { requireAck: true });

    assert.equal(
      await deliverNextQueuedMessage(delivery(inbox, clock, [], record, "away", false)),
      "held",
    );
    assert.equal((await inbox.claimNext())?.id, id);
  });
});

test("schedules the next occurrence of a recurring message once", async () => {
  await withInbox(async (inbox, clock) => {
    const record = recorder();
    clock.now = new Date(2026, 10, 25, 8, 0).getTime();
    await inbox.enqueue("Bom dia.", {
      repeat: { recurrence: "daily", clockTime: "08:00" },
    });

    await deliverNextQueuedMessage(delivery(inbox, clock, [], record));

    const scheduled = await inbox.listScheduled();
    assert.equal(scheduled.length, 1);
    assert.equal(scheduled[0]?.deliverAt, new Date(2026, 10, 26, 8, 0).getTime());
    assert.equal(scheduled[0]?.recurrence, "daily");
  });
});

test("returns a message to the queue when speaking fails", async () => {
  await withInbox(async (inbox, clock) => {
    const id = await inbox.enqueue("Aviso.");
    const failing = {
      ...delivery(inbox, clock, [], recorder()),
      speak: async () => {
        throw new Error("playback failed");
      },
    };

    await assert.rejects(deliverNextQueuedMessage(failing), /playback failed/);
    assert.equal((await inbox.claimNext())?.id, id);
  });
});
