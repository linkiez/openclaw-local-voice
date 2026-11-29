import { runCommand, type CommandRunner } from "./system-command.js";

const PACTL_TIMEOUT_MS = 2_000;
const MAX_VOLUME = 0x10000 * 1.5;

interface SinkInput {
  index: number;
  volume: Record<string, { value: number }>;
  properties?: Record<string, string>;
}

function isSinkInput(value: unknown): value is SinkInput {
  return (
    typeof value === "object" &&
    value !== null &&
    "index" in value &&
    Number.isInteger(value.index) &&
    "volume" in value &&
    typeof value.volume === "object" &&
    value.volume !== null
  );
}

/** Restores the volumes changed by `duckOtherAudio`. */
export type RestoreVolume = () => Promise<void>;

/**
 * Lowers every other playing stream while the assistant speaks.
 *
 * Failures are ignored: ducking is a comfort feature and must not stop speech.
 *
 * @param ratio - Volume multiplier applied to other streams, between 0 and 1.
 * @param run - Command runner, injectable for tests.
 * @returns A function that restores the original volumes.
 * @example
 * ```typescript
 * const restore = await duckOtherAudio(0.3);
 * try { await speak(); } finally { await restore(); }
 * ```
 */
export async function duckOtherAudio(
  ratio: number,
  run: CommandRunner = runCommand,
): Promise<RestoreVolume> {
  let streams: SinkInput[] = [];
  try {
    const parsed: unknown = JSON.parse(
      await run("pactl", ["--format=json", "list", "sink-inputs"], PACTL_TIMEOUT_MS),
    );
    streams = Array.isArray(parsed)
      ? parsed
          .filter(isSinkInput)
          .filter((stream) => stream.properties?.["application.name"] !== "paplay")
      : [];
  } catch {
    return async () => undefined;
  }

  const original = new Map<number, number[]>();
  for (const stream of streams) {
    const channels = Object.values(stream.volume)
      .map((channel) => channel.value)
      .filter((value) => Number.isFinite(value) && value >= 0 && value <= MAX_VOLUME);
    if (channels.length === 0) {
      continue;
    }
    try {
      await run(
        "pactl",
        ["set-sink-input-volume", String(stream.index), ...channels.map((value) => String(Math.round(value * ratio)))],
        PACTL_TIMEOUT_MS,
      );
      original.set(stream.index, channels);
    } catch {
      // The stream may have ended between listing and ducking.
    }
  }

  return async () => {
    for (const [index, channels] of original) {
      await run(
        "pactl",
        ["set-sink-input-volume", String(index), ...channels.map((value) => String(Math.round(value)))],
        PACTL_TIMEOUT_MS,
      ).catch(() => undefined);
    }
  };
}
