import assert from "node:assert/strict";
import test from "node:test";

import { duckOtherAudio } from "../src/ducking.js";
import { isUserPresent } from "../src/presence.js";
import { sendTelegram } from "../src/telegram.js";

function gdbus(locked: string, idle: string) {
  return async (_executable: string, args: string[]) =>
    args.includes("org.gnome.ScreenSaver.GetActive") ? locked : idle;
}

test("treats a locked screen or long idle time as away", async () => {
  assert.equal(await isUserPresent(600_000, gdbus("(true,)\n", "(uint64 0,)\n")), false);
  assert.equal(await isUserPresent(600_000, gdbus("(false,)\n", "(uint64 700000,)\n")), false);
  assert.equal(await isUserPresent(600_000, gdbus("(false,)\n", "(uint64 1000,)\n")), true);
});

test("assumes presence when the desktop cannot be queried", async () => {
  assert.equal(
    await isUserPresent(600_000, async () => {
      throw new Error("no session bus");
    }),
    true,
  );
});

test("sends Telegram messages through the OpenClaw CLI without a shell", async () => {
  const calls: string[][] = [];
  const run = async (executable: string, args: string[]) => {
    calls.push([executable, ...args]);
    return "{}";
  };

  assert.equal(
    await sendTelegram("Oi; rm -rf /", { command: "openclaw", account: "default", target: undefined }, run),
    false,
  );
  assert.equal(
    await sendTelegram("Oi; rm -rf /", { command: "openclaw", account: "default", target: "12345" }, run),
    true,
  );
  assert.deepEqual(calls, [[
    "openclaw", "message", "send", "--channel", "telegram", "--account", "default",
    "--target", "12345", "--message", "Oi; rm -rf /", "--json",
  ]]);
  await assert.rejects(
    sendTelegram("Oi", { command: "openclaw", account: "default", target: "@user" }, run),
    /malformed/,
  );
});

test("ducks other streams and restores their volumes", async () => {
  const calls: string[][] = [];
  const run = async (_executable: string, args: string[]) => {
    calls.push(args);
    return args[1] === "list"
      ? JSON.stringify([
          { index: 7, volume: { "front-left": { value: 40000 }, "front-right": { value: 30000 } }, properties: { "application.name": "Firefox" } },
          { index: 9, volume: { mono: { value: 65536 } }, properties: { "application.name": "paplay" } },
        ])
      : "";
  };

  const restore = await duckOtherAudio(0.5, run);
  await restore();

  assert.deepEqual(calls.slice(1), [
    ["set-sink-input-volume", "7", "20000", "15000"],
    ["set-sink-input-volume", "7", "40000", "30000"],
  ]);
});

test("ignores ducking failures", async () => {
  const restore = await duckOtherAudio(0.3, async () => {
    throw new Error("pactl missing");
  });
  await restore();
});
