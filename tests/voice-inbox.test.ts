import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { LocalVoiceInbox } from "../src/voice-inbox.js";

async function withInbox(
  action: (inbox: LocalVoiceInbox) => Promise<void>,
  now?: () => number,
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "openclaw-voice-inbox-"));
  try {
    await action(new LocalVoiceInbox(directory, now));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("releases a failed delivery back to the pending queue", async () => {
  await withInbox(async (inbox) => {
    const id = await inbox.enqueue("Mensagem para falar.");
    const claimed = await inbox.claimNext();

    assert.equal(claimed?.id, id);
    assert.equal(claimed?.text, "Mensagem para falar.");

    await inbox.release(id);
    const retried = await inbox.claimNext();

    assert.equal(retried?.id, id);
    assert.equal(retried?.text, "Mensagem para falar.");
    await inbox.acknowledge(id);
    assert.equal(await inbox.claimNext(), null);
  });
});

test("recovers messages left in processing after a service restart", async () => {
  await withInbox(async (inbox) => {
    const id = await inbox.enqueue("Mensagem persistente.");
    assert.equal((await inbox.claimNext())?.id, id);

    const restartedInbox = new LocalVoiceInbox(inbox.directory);
    await restartedInbox.recoverInterrupted();

    assert.equal((await restartedInbox.claimNext())?.text, "Mensagem persistente.");
    await restartedInbox.acknowledge(id);
  });
});

test("rejects blank and oversized messages before queueing", async () => {
  await withInbox(async (inbox) => {
    await assert.rejects(inbox.enqueue("   "), /must not be empty/);
    await assert.rejects(inbox.enqueue("a".repeat(1_001)), /exceeds 1000 characters/);
    assert.equal(await inbox.claimNext(), null);
  });
});

test("holds a delayed message until its delivery time", async () => {
  let currentTime = 1_800_000_000_000;
  await withInbox(async (inbox) => {
    const id = await inbox.enqueue("Alarme de dez minutos.", { delayMs: 600_000 });

    assert.equal(await inbox.claimNext(), null);
    currentTime += 599_999;
    assert.equal(await inbox.claimNext(), null);
    currentTime += 1;

    const claimed = await inbox.claimNext();
    assert.equal(claimed?.id, id);
    assert.equal(claimed?.text, "Alarme de dez minutos.");
    await inbox.acknowledge(id);
  }, () => currentTime);
});

test("delivers an immediate message while an earlier one is still delayed", async () => {
  let currentTime = 1_800_000_000_000;
  await withInbox(async (inbox) => {
    const delayedId = await inbox.enqueue("Mais tarde.", { delayMs: 60_000 });
    currentTime += 1_000;
    const immediateId = await inbox.enqueue("Agora.");

    assert.equal((await inbox.claimNext())?.id, immediateId);
    await inbox.acknowledge(immediateId);
    assert.equal(await inbox.claimNext(), null);

    currentTime += 59_000;
    assert.equal((await inbox.claimNext())?.id, delayedId);
    await inbox.acknowledge(delayedId);
  }, () => currentTime);
});

test("keeps a delayed message scheduled across a service restart", async () => {
  let currentTime = 1_800_000_000_000;
  await withInbox(async (inbox) => {
    const id = await inbox.enqueue("Alarme persistente.", { delayMs: 60_000 });

    const restartedInbox = new LocalVoiceInbox(inbox.directory, () => currentTime);
    await restartedInbox.recoverInterrupted();
    assert.equal(await restartedInbox.claimNext(), null);

    currentTime += 60_000;
    assert.equal((await restartedInbox.claimNext())?.id, id);
    await restartedInbox.acknowledge(id);
  }, () => currentTime);
});

test("rejects delays that are negative, fractional, or longer than seven days", async () => {
  await withInbox(async (inbox) => {
    await assert.rejects(inbox.enqueue("a", { delayMs: -1 }), /delay/);
    await assert.rejects(inbox.enqueue("a", { delayMs: 1.5 }), /delay/);
    await assert.rejects(inbox.enqueue("a", { delayMs: 604_800_001 }), /delay/);
    assert.equal(await inbox.claimNext(), null);
  });
});

test("keeps the acknowledgement request and attempt count with the message", async () => {
  await withInbox(async (inbox) => {
    const plainId = await inbox.enqueue("Aviso simples.");
    const plain = await inbox.claimNext();
    assert.equal(plain?.requireAck, false);
    assert.equal(plain?.attempt, 0);
    await inbox.acknowledge(plainId);

    const id = await inbox.enqueue("Alarme.", { requireAck: true, attempt: 2 });
    const claimed = await inbox.claimNext();
    assert.equal(claimed?.requireAck, true);
    assert.equal(claimed?.attempt, 2);
    await inbox.acknowledge(id);
  });
});

test("lists and cancels only messages that are still scheduled", async () => {
  let currentTime = 1_800_000_000_000;
  await withInbox(async (inbox) => {
    const dueId = await inbox.enqueue("Agora.");
    await inbox.enqueue("Em dez minutos.", { delayMs: 600_000 });
    await inbox.enqueue("Em uma hora.", { delayMs: 3_600_000 });

    assert.deepEqual(
      (await inbox.listScheduled()).map(({ text, deliverAt }) => ({ text, deliverAt })),
      [
        { text: "Em dez minutos.", deliverAt: currentTime + 600_000 },
        { text: "Em uma hora.", deliverAt: currentTime + 3_600_000 },
      ],
    );

    assert.equal(await inbox.cancelScheduled(), 2);
    assert.deepEqual(await inbox.listScheduled(), []);
    assert.equal((await inbox.claimNext())?.id, dueId);
    await inbox.acknowledge(dueId);
    currentTime += 3_600_000;
    assert.equal(await inbox.claimNext(), null);
  }, () => currentTime);
});

test("keeps recurrence, agent, and absolute delivery time with the message", async () => {
  let currentTime = 1_800_000_000_000;
  await withInbox(async (inbox) => {
    const id = await inbox.enqueue("Tomar remédio.", {
      deliverAt: currentTime + 3_600_000,
      repeat: { recurrence: "daily", clockTime: "08:00" },
      agentId: "infra-monitor",
    });

    assert.deepEqual(
      (await inbox.listScheduled()).map(({ deliverAt, recurrence }) => ({ deliverAt, recurrence })),
      [{ deliverAt: currentTime + 3_600_000, recurrence: "daily" }],
    );
    currentTime += 3_600_000;
    const claimed = await inbox.claimNext();
    assert.equal(claimed?.id, id);
    assert.deepEqual(claimed?.repeat, { recurrence: "daily", clockTime: "08:00" });
    assert.equal(claimed?.agentId, "infra-monitor");
    await inbox.acknowledge(id);
  }, () => currentTime);
});

test("rejects invalid recurrence, agent, and far delivery times", async () => {
  await withInbox(async (inbox) => {
    await assert.rejects(
      inbox.enqueue("a", { repeat: { recurrence: "hourly", clockTime: "08:00" } as never }),
      /recurrence/,
    );
    await assert.rejects(inbox.enqueue("a", { agentId: "Bad Agent!" }), /agent ID/);
    await assert.rejects(
      inbox.enqueue("a", { deliverAt: Date.now() + 8 * 86_400_000 }),
      /within 7 days/,
    );
  });
});
