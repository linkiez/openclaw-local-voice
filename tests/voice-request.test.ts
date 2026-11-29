import assert from "node:assert/strict";
import test from "node:test";

import { parseVoiceQueueRequest } from "../src/voice-request.js";

const NOW = new Date(2026, 10, 25, 10, 0).getTime();

test("converts a delay request into queue options", () => {
  assert.deepEqual(parseVoiceQueueRequest({ text: "Oi", delaySeconds: 60 }, NOW), {
    text: "Oi",
    options: { requireAck: false, delayMs: 60_000 },
  });
});

test("schedules a recurring clock-time request with its agent", () => {
  assert.deepEqual(
    parseVoiceQueueRequest(
      { text: "Bom dia", at: "08:00", repeat: "weekdays", requireAck: true, agentId: "main" },
      NOW,
    ),
    {
      text: "Bom dia",
      options: {
        requireAck: true,
        deliverAt: new Date(2026, 10, 26, 8, 0).getTime(),
        repeat: { recurrence: "weekdays", clockTime: "08:00" },
        agentId: "main",
      },
    },
  );
});

test("rejects malformed requests", () => {
  assert.throws(() => parseVoiceQueueRequest({}, NOW), /include text/);
  assert.throws(() => parseVoiceQueueRequest({ text: "a", delaySeconds: "2" }, NOW), /delay/);
  assert.throws(() => parseVoiceQueueRequest({ text: "a", repeat: "daily" }, NOW), /requires a time/);
  assert.throws(() => parseVoiceQueueRequest({ text: "a", at: "8h" }, NOW), /HH:MM/);
  assert.throws(() => parseVoiceQueueRequest({ text: "a", at: "08:00", repeat: "hourly" }, NOW), /daily or weekdays/);
});
