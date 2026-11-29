import { spokenText } from "./audio.js";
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
   * @returns Mono PCM16 audio.
   */
  synthesize(text: string, speed?: number): Promise<PcmAudio>;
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
   * @param play - Playback function, injectable for tests.
   */
  constructor(
    private readonly synthesizer: SpeechSynthesizer,
    private readonly play: (
      pcm16: Buffer,
      sampleRate: number,
    ) => Promise<void> = playPcm,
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
   * @param remember - Whether to keep the text as the last repeatable reply.
   * @returns False when the text has nothing speakable.
   * @throws {Error} If synthesis or playback fails.
   */
  async speak(text: string, remember = false): Promise<boolean> {
    const chunks = splitSentences(spokenText(text));
    const first = chunks[0];
    if (first === undefined) {
      return false;
    }
    if (remember) {
      this.remembered = text;
    }

    let pending: Promise<PcmAudio> | undefined = this.synthesizer.synthesize(
      first,
      this.speed,
    );
    try {
      for (let index = 0; pending; index += 1) {
        const audio = await pending;
        const next = chunks[index + 1];
        pending =
          next === undefined
            ? undefined
            : this.synthesizer.synthesize(next, this.speed);
        await this.play(audio.pcm16, audio.sampleRate);
      }
    } catch (error) {
      pending?.catch(() => undefined);
      throw error;
    }
    return true;
  }
}
