import { spokenText } from "./audio.js";
import type { RestoreVolume } from "./ducking.js";
import { playPcm } from "./playback.js";
import type { PcmAudio } from "./tts-worker-client.js";

const MERGE_LENGTH = 120;
const MAX_CHUNK_LENGTH = 240;
const SPEEDS = { slower: 0.8, normal: 0.95, faster: 1.1 } as const;

/** Speech rate presets selectable by voice. */
export type SpeechPace = keyof typeof SPEEDS;

/** Synthesizer contract satisfied by the Kokoro worker client. */
export interface SpeechSynthesizer {
  /**
   * Synthesizes one text chunk.
   *
   * @param text - Plain text to speak.
   * @param speed - Speech rate.
   * @param voice - Optional voice name.
   * @returns Mono PCM16 audio.
   */
  synthesize(text: string, speed?: number, voice?: string): Promise<PcmAudio>;
}

/** Per-utterance speech options. */
export interface SpeakOptions {
  /** Keep the text as the last repeatable reply. */
  remember?: boolean;
  /** Voice to use instead of the worker default. */
  voice?: string | undefined;
}

/** Playback and ducking hooks, injectable for tests. */
export interface SpeakerHooks {
  /** Plays one PCM16 chunk. */
  play?: (pcm16: Buffer, sampleRate: number) => Promise<void>;
  /** Lowers other audio for the duration of one utterance. */
  duck?: () => Promise<RestoreVolume>;
}

/**
 * Splits text into short chunks at sentence boundaries.
 *
 * Short neighbouring sentences are merged and overlong ones are cut at a
 * space, so the first chunk can be synthesized and played quickly.
 *
 * @param text - Plain text to speak.
 * @returns Non-empty chunks in speaking order.
 * @example
 * ```typescript
 * splitSentences("Tudo certo. O backup terminou às três."); // one merged chunk
 * ```
 */
export function splitSentences(text: string): string[] {
  const chunks: string[] = [];
  for (const sentence of text.split(/(?<=[.!?…])\s+/)) {
    let rest = sentence.trim();
    while (rest.length > MAX_CHUNK_LENGTH) {
      const cut = rest.lastIndexOf(" ", MAX_CHUNK_LENGTH);
      const end = cut > 0 ? cut : MAX_CHUNK_LENGTH;
      chunks.push(rest.slice(0, end).trim());
      rest = rest.slice(end).trim();
    }
    if (!rest) {
      continue;
    }
    const previous = chunks.at(-1);
    if (previous && previous.length + rest.length + 1 <= MERGE_LENGTH) {
      chunks[chunks.length - 1] = `${previous} ${rest}`;
    } else {
      chunks.push(rest);
    }
  }
  return chunks;
}

/**
 * Speaks text chunk by chunk, synthesizing the next chunk during playback.
 */
export class Speaker {
  private speed: number = SPEEDS.normal;
  private remembered: string | undefined;

  /**
   * Creates a speaker on top of a synthesizer and a playback function.
   *
   * @param synthesizer - Local text-to-speech engine.
   * @param hooks - Optional playback and ducking functions.
   */
  constructor(
    private readonly synthesizer: SpeechSynthesizer,
    private readonly hooks: SpeakerHooks = {},
  ) {}

  /** Last reply stored with `remember`, available for "repete". */
  get lastReply(): string | undefined {
    return this.remembered;
  }

  /**
   * Selects the speech rate used from the next utterance on.
   *
   * @param pace - Rate preset.
   */
  setPace(pace: SpeechPace): void {
    this.speed = SPEEDS[pace];
  }

  /**
   * Speaks text after removing markup.
   *
   * @param text - Reply or notice to speak.
   * @param options - Whether to remember the text and which voice to use.
   * @returns False when the text has nothing speakable.
   * @throws {Error} If synthesis or playback fails.
   */
  async speak(text: string, options: SpeakOptions = {}): Promise<boolean> {
    const { remember = false, voice } = options;
    const play = this.hooks.play ?? playPcm;
    const chunks = splitSentences(spokenText(text));
    const first = chunks[0];
    if (first === undefined) {
      return false;
    }
    if (remember) {
      this.remembered = text;
    }

    const synthesize = (chunk: string) =>
      voice === undefined
        ? this.synthesizer.synthesize(chunk, this.speed)
        : this.synthesizer.synthesize(chunk, this.speed, voice);
    let pending: Promise<PcmAudio> | undefined = synthesize(first);
    const restore = await (this.hooks.duck?.() ?? Promise.resolve(undefined));
    try {
      for (let index = 0; pending; index += 1) {
        const audio = await pending;
        const next = chunks[index + 1];
        pending = next === undefined ? undefined : synthesize(next);
        await play(audio.pcm16, audio.sampleRate);
      }
    } catch (error) {
      pending?.catch(() => undefined);
      throw error;
    } finally {
      await restore?.();
    }
    return true;
  }
}
