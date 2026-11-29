/** How often a scheduled voice message recurs. */
export type Recurrence = "daily" | "weekdays";

/** Hour and minute of a local 24-hour clock time. */
export interface ClockTime {
  /** Hour from 0 to 23. */
  hour: number;
  /** Minute from 0 to 59. */
  minute: number;
}

const CLOCK_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const SATURDAY = 6;
const SUNDAY = 0;
const MAX_DAYS_AHEAD = 7;

/**
 * Checks whether a value names a supported recurrence.
 *
 * @param value - Untrusted value from a request.
 * @returns Whether the value is "daily" or "weekdays".
 */
export function isRecurrence(value: unknown): value is Recurrence {
  return value === "daily" || value === "weekdays";
}

/**
 * Parses a local 24-hour "HH:MM" time.
 *
 * @param value - Clock time such as "07:30".
 * @returns Hour and minute, or null when the format is invalid.
 */
export function parseClockTime(value: string): ClockTime | null {
  const match = CLOCK_PATTERN.exec(value);
  return match?.[1] && match[2]
    ? { hour: Number(match[1]), minute: Number(match[2]) }
    : null;
}

/**
 * Finds the next local time strictly after `now` that matches a clock time.
 *
 * @param clockTime - Local "HH:MM" time.
 * @param recurrence - Optional recurrence; "weekdays" skips Saturday and Sunday.
 * @param now - Reference epoch milliseconds.
 * @returns Epoch milliseconds of the next occurrence.
 * @throws {Error} When the clock time is invalid.
 * @example
 * ```typescript
 * nextOccurrence("08:00", "weekdays", Date.now());
 * ```
 */
export function nextOccurrence(
  clockTime: string,
  recurrence: Recurrence | undefined,
  now: number,
): number {
  const time = parseClockTime(clockTime);
  if (!time) {
    throw new Error("Voice message clock time must use HH:MM");
  }
  const reference = new Date(now);
  for (let days = 0; days <= MAX_DAYS_AHEAD; days += 1) {
    const candidate = new Date(
      reference.getFullYear(),
      reference.getMonth(),
      reference.getDate() + days,
      time.hour,
      time.minute,
    );
    const weekday = candidate.getDay();
    const skipped =
      recurrence === "weekdays" && (weekday === SATURDAY || weekday === SUNDAY);
    if (candidate.getTime() > now && !skipped) {
      return candidate.getTime();
    }
  }
  throw new Error("Voice message clock time has no occurrence in the next week");
}
