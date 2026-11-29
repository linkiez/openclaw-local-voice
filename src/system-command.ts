import { execFile } from "node:child_process";

/** Runs an executable without a shell and resolves with its standard output. */
export type CommandRunner = (
  executable: string,
  args: string[],
  timeoutMs: number,
) => Promise<string>;

/**
 * Default shell-free command runner with a bounded output buffer.
 *
 * @param executable - Program to run.
 * @param args - Program arguments.
 * @param timeoutMs - Maximum run time.
 * @returns Standard output.
 * @throws {Error} When the program fails, times out, or cannot start.
 */
export const runCommand: CommandRunner = (executable, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    execFile(
      executable,
      args,
      { encoding: "utf8", maxBuffer: 256 * 1024, timeout: timeoutMs },
      (error, stdout) => {
        if (error) {
          reject(new Error(`${executable} failed`, { cause: error }));
          return;
        }
        resolve(stdout);
      },
    );
  });
