import assert from "node:assert/strict";
import test from "node:test";

import { nextOccurrence, parseClockTime } from "../src/schedule.js";

function local(day: number, hour: number, minute: number): number {
  return new Date(2026, 10, day, hour, minute).getTime();
}

test("parses 24-hour clock times", () => {
  assert.deepEqual(parseClockTime("07:05"), { hour: 7, minute: 5 });
  assert.deepEqual(parseClockTime("23:59"), { hour: 23, minute: 59 });
  assert.equal(parseClockTime("24:00"), null);
  assert.equal(parseClockTime("7:5"), null);
  assert.equal(parseClockTime("amanhã"), null);
});

test("schedules a one-off time later today or tomorrow", () => {
  // 2026-11-25 is a Wednesday.
  assert.equal(nextOccurrence("15:00", undefined, local(25, 10, 0)), local(25, 15, 0));
  assert.equal(nextOccurrence("09:00", undefined, local(25, 10, 0)), local(26, 9, 0));
  assert.equal(nextOccurrence("10:00", undefined, local(25, 10, 0)), local(26, 10, 0));
});

test("skips weekends for weekday recurrences", () => {
  // 2026-11-27 is a Friday; the next weekday is Monday the 30th.
  assert.equal(nextOccurrence("08:00", "weekdays", local(27, 9, 0)), local(30, 8, 0));
  assert.equal(nextOccurrence("08:00", "weekdays", local(28, 7, 0)), local(30, 8, 0));
  assert.equal(nextOccurrence("08:00", "daily", local(28, 9, 0)), local(29, 8, 0));
});

test("rejects an invalid clock time", () => {
  assert.throws(() => nextOccurrence("25:00", "daily", local(25, 10, 0)), /clock time/);
});
