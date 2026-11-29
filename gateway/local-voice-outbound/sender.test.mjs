import assert from "node:assert/strict";
import test from "node:test";

import { createVoiceSender } from "./sender.mjs";

test("sends the text as stdin to a fixed node command over SSH", async () => {
  let invocation;
  const send = createVoiceSender({
    target: "linkiez@192.168.3.2",
    runCommand: async (target, input) => {
      invocation = { target, input };
      return '{"id":"message-1"}';
    },
  });

  assert.equal(await send("Fale este aviso."), "message-1");
  assert.deepEqual(invocation, {
    target: "linkiez@192.168.3.2",
    input: '{"text":"Fale este aviso."}\n',
  });
});

test("does not pass message text into an SSH target", async () => {
  let called = false;
  const send = createVoiceSender({
    target: "linkiez@192.168.3.2; touch /tmp/unsafe",
    runCommand: async () => {
      called = true;
      return '{"id":"message-1"}';
    },
  });

  await assert.rejects(send("hello"), /SSH target/);
  assert.equal(called, false);
});

test("rejects a malformed remote queue acknowledgement", async () => {
  const send = createVoiceSender({
    target: "linkiez@192.168.3.2",
    runCommand: async () => '{"unexpected":true}',
  });

  await assert.rejects(send("hello"), /invalid queue acknowledgement/);
});

test("forwards a delivery delay to the voice node", async () => {
  let input;
  const send = createVoiceSender({
    target: "linkiez@192.168.3.2",
    runCommand: async (_target, payload) => {
      input = payload;
      return '{"id":"message-1"}';
    },
  });

  assert.equal(
    await send("Seu alarme tocou.", undefined, { delaySeconds: 600, requireAck: true }),
    "message-1",
  );
  assert.equal(
    input,
    '{"text":"Seu alarme tocou.","delaySeconds":600,"requireAck":true}\n',
  );
});

test("rejects an invalid delivery delay before contacting the node", async () => {
  let called = false;
  const send = createVoiceSender({
    target: "linkiez@192.168.3.2",
    runCommand: async () => {
      called = true;
      return '{"id":"message-1"}';
    },
  });

  await assert.rejects(send("hello", undefined, { delaySeconds: -5 }), /delay/);
  await assert.rejects(send("hello", undefined, { delaySeconds: 604_801 }), /delay/);
  await assert.rejects(send("hello", undefined, { delaySeconds: 1.5 }), /delay/);
  await assert.rejects(send("hello", undefined, { requireAck: "yes" }), /requireAck/);
  assert.equal(called, false);
});

test("forwards a clock time, recurrence, and calling agent", async () => {
  let input;
  const send = createVoiceSender({
    target: "linkiez@192.168.3.2",
    runCommand: async (_target, payload) => {
      input = payload;
      return '{"id":"message-1"}';
    },
  });

  await send("Bom dia!", undefined, { at: "08:00", repeat: "weekdays", agentId: "main" });
  assert.equal(
    input,
    '{"text":"Bom dia!","at":"08:00","repeat":"weekdays","agentId":"main"}\n',
  );
  await assert.rejects(send("a", undefined, { at: "8h" }), /HH:MM/);
  await assert.rejects(send("a", undefined, { repeat: "daily" }), /with a time/);
  await assert.rejects(send("a", undefined, { agentId: "Bad Agent" }), /agentId/);
});
