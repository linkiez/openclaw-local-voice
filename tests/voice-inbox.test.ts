import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { LocalVoiceInbox } from "../src/voice-inbox.js";

async function withInbox(
  action: (inbox: LocalVoiceInbox) => Promise<void>,
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "openclaw-voice-inbox-"));
  try {
    await action(new LocalVoiceInbox(directory));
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
