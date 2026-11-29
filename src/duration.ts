import { normalizeTokens } from "./audio.js";

const MAX_MINUTES = 24 * 60;
const UNITS: Record<string, number> = {
  um: 1,
  uma: 1,
  dois: 2,
  duas: 2,
  tres: 3,
  quatro: 4,
  cinco: 5,
  seis: 6,
  sete: 7,
  oito: 8,
  nove: 9,
  dez: 10,
  onze: 11,
  doze: 12,
  quinze: 15,
};
const TENS: Record<string, number> = {
  vinte: 20,
  trinta: 30,
  quarenta: 40,
  cinquenta: 50,
};
const UNIT_WORDS = Object.keys(UNITS).join("|");
const TENS_WORDS = Object.keys(TENS).join("|");
const NUMBER = `(\\d+|(?:${TENS_WORDS})(?: e (?:${UNIT_WORDS}))?|${UNIT_WORDS})`;
const HOURS_PATTERN = new RegExp(`\\b${NUMBER} horas?\\b`);
const MINUTES_PATTERN = new RegExp(`\\b${NUMBER} minutos?\\b`);

function spokenNumber(phrase: string): number {
  if (/^\d+$/.test(phrase)) {
    return Number(phrase);
  }
  return phrase
    .split(" e ")
    .reduce((total, word) => total + (TENS[word] ?? UNITS[word] ?? 0), 0);
}

/**
 * Reads a spoken Portuguese duration such as "meia hora" or "dez minutos".
 *
 * @param text - Transcribed speech that may contain a duration.
 * @returns Whole minutes between 1 and 1,440, or null when none is recognized.
 * @example
 * ```typescript
 * parseDurationMinutes("silêncio por uma hora e meia"); // 90
 * ```
 */
export function parseDurationMinutes(text: string): number | null {
  const normalized = normalizeTokens(text).join(" ");
  const hours = HOURS_PATTERN.exec(normalized);
  const minutes = MINUTES_PATTERN.exec(normalized);
  let total = 0;
  if (hours?.[1]) {
    total += spokenNumber(hours[1]) * 60;
    if (/\bhoras? e meia\b/.test(normalized)) {
      total += 30;
    }
  } else if (/\bmeia hora\b/.test(normalized)) {
    total += 30;
  }
  if (minutes?.[1]) {
    total += spokenNumber(minutes[1]);
  }
  return total >= 1 && total <= MAX_MINUTES ? total : null;
}
