import { runCommand, type CommandRunner } from "./system-command.js";

const GDBUS_TIMEOUT_MS = 2_000;
const IDLE_PATTERN = /^\(uint64 (\d+),\)$/;
const LOCKED_PATTERN = /^\((true|false),\)$/;

/**
 * Detects whether the user is at the computer from the GNOME session state.
 *
 * The user counts as away when the screen is locked or input has been idle
 * for at least `awayIdleMs`. When GNOME cannot be queried the user counts as
 * present, so the assistant keeps speaking instead of going silent.
 *
 * @param awayIdleMs - Idle time after which the user is considered away.
 * @param run - Command runner, injectable for tests.
 * @returns True when the user is considered present.
 * @example
 * ```typescript
 * if (!(await isUserPresent(10 * 60_000))) { // hold or forward the message }
 * ```
 */
export async function isUserPresent(
  awayIdleMs: number,
  run: CommandRunner = runCommand,
): Promise<boolean> {
  try {
    const locked = LOCKED_PATTERN.exec(
      (
        await run(
          "gdbus",
          [
            "call", "--session",
            "--dest", "org.gnome.ScreenSaver",
            "--object-path", "/org/gnome/ScreenSaver",
            "--method", "org.gnome.ScreenSaver.GetActive",
          ],
          GDBUS_TIMEOUT_MS,
        )
      ).trim(),
    );
    if (locked?.[1] === "true") {
      return false;
    }
    const idle = IDLE_PATTERN.exec(
      (
        await run(
          "gdbus",
          [
            "call", "--session",
            "--dest", "org.gnome.Mutter.IdleMonitor",
            "--object-path", "/org/gnome/Mutter/IdleMonitor/Core",
            "--method", "org.gnome.Mutter.IdleMonitor.GetIdletime",
          ],
          GDBUS_TIMEOUT_MS,
        )
      ).trim(),
    );
    return !idle?.[1] || Number(idle[1]) < awayIdleMs;
  } catch {
    return true;
  }
}
