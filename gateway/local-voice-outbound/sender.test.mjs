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
