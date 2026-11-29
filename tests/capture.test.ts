import assert from "node:assert/strict";
import test from "node:test";

import { captureUtterance, FRAME_BYTES, Microphone } from "../src/capture.js";

class FrameSource {
  constructor(private readonly frames: Buffer[]) {}

  async readFrame(): Promise<Buffer | null> {
    return this.frames.shift() ?? null;
  }
}

function frame(sample: number): Buffer {
  const buffer = Buffer.alloc(FRAME_BYTES);
  for (let offset = 0; offset < buffer.length; offset += 2) {
    buffer.writeInt16LE(sample, offset);
  }
  return buffer;
}

test("captures voiced frames with pre-roll and stops after silence", async () => {
  const source = new FrameSource([
    ...Array.from({ length: 5 }, () => frame(0)),
    ...Array.from({ length: 4 }, () => frame(500)),
    ...Array.from({ length: 7 }, () => frame(0)),
  ]);

  const audio = await captureUtterance(source, 1_000);

  assert.ok(audio);
  assert.equal(audio.length, 14 * FRAME_BYTES);
});

test("returns null when the capture window contains no speech", async () => {
  const source = new FrameSource([frame(0), frame(0)]);

  assert.equal(await captureUtterance(source, 1_000), null);
});

test("checks for queued speech only after sustained silence and resets pre-roll", async () => {
  const source = new FrameSource([
    ...Array.from({ length: 20 }, () => frame(0)),
    ...Array.from({ length: 4 }, () => frame(500)),
    ...Array.from({ length: 7 }, () => frame(0)),
  ]);
  const idleDurations: number[] = [];

  const audio = await captureUtterance(source, undefined, async (durationMs) => {
    idleDurations.push(durationMs);
    return true;
  });

  assert.ok(audio);
  assert.deepEqual(idleDurations, [2_000]);
  assert.equal(audio.readInt16LE(0), 500);
});

test("rejects a malformed short PCM frame", async () => {
  const source = new FrameSource([Buffer.alloc(FRAME_BYTES - 1)]);

  await assert.rejects(
    captureUtterance(source, 1_000),
    /invalid audio frame/,
  );
});

test("fails a pending read when the capture stream delivers no audio", async () => {
  const microphone = new Microphone({ command: "sleep", args: ["30"], stallMs: 100 });
  await microphone.start();
  try {
    await assert.rejects(microphone.readFrame(), /stalled/);
  } finally {
    await microphone.stop();
  }
});

test("returns null on a read timeout shorter than the stall timeout", async () => {
  const microphone = new Microphone({ command: "sleep", args: ["30"], stallMs: 5_000 });
  await microphone.start();
  try {
    assert.equal(await microphone.readFrame(50), null);
  } finally {
    await microphone.stop();
  }
});
