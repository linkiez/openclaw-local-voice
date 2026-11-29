import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

import { appConfig } from "./config.js";

const runFile = promisify(execFile);

/**
 * Plays the configured bell sound on the default output.
 *
 * @returns A promise resolved when playback ends.
 * @throws {Error} If `paplay` fails or takes longer than five seconds.
 */
export async function playLocalBell(): Promise<void> {
  try {
    await runFile("paplay", [appConfig.wakeBellPath], {
      timeout: 5_000,
      maxBuffer: 64 * 1024,
    });
  } catch (error) {
    throw new Error("Local bell playback failed", { cause: error });
  }
}

/**
 * Plays mono PCM16 audio on the default output.
 *
 * @param pcm16 - Little-endian signed 16-bit samples.
 * @param sampleRate - Sample rate in hertz.
 * @returns A promise resolved when playback ends.
 * @throws {Error} If the playback process cannot start or exits with an error.
 */
export async function playPcm(pcm16: Buffer, sampleRate: number): Promise<void> {
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const player = spawn(
      "paplay",
      ["--raw", "--format=s16le", `--rate=${sampleRate}`, "--channels=1"],
      { stdio: ["pipe", "ignore", "ignore"] },
    );
    if (!player.stdin) {
      player.kill();
      rejectPromise(new Error("Local playback process has no audio input"));
      return;
    }
    player.once("error", (error) => {
      rejectPromise(
        new Error("Local audio playback could not start", { cause: error }),
      );
    });
    player.once("close", (code) => {
      if (code === 0) {
        resolvePromise();
      } else {
        rejectPromise(new Error("Local speech playback failed"));
      }
    });
    player.stdin.once("error", (error) => {
      rejectPromise(
        new Error("Could not send audio to the playback device", { cause: error }),
      );
    });
    player.stdin.end(pcm16);
  });
}
