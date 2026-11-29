import { runCommand, type CommandRunner } from "./system-command.js";

const SEND_TIMEOUT_MS = 30_000;
const TARGET_PATTERN = /^-?\d{1,20}$/;
const ACCOUNT_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Telegram destination used for messages the user must not miss. */
export interface TelegramDestination {
  /** OpenClaw CLI executable. */
  command: string;
  /** Telegram account configured in the Gateway. */
  account: string;
  /** Numeric chat ID; escalation is disabled when absent. */
  target: string | undefined;
}

/**
 * Sends one text message to the user's Telegram chat through the Gateway.
 *
 * @param text - Message text.
 * @param destination - CLI, account, and chat ID.
 * @param run - Command runner, injectable for tests.
 * @returns False when no destination is configured.
 * @throws {Error} When the destination is malformed or the Gateway rejects the send.
 * @example
 * ```typescript
 * await sendTelegram("Alarme não confirmado.", { command: "openclaw", account: "default", target: "123" });
 * ```
 */
export async function sendTelegram(
  text: string,
  destination: TelegramDestination,
  run: CommandRunner = runCommand,
): Promise<boolean> {
  const { command, account, target } = destination;
  if (!target) {
    return false;
  }
  if (!TARGET_PATTERN.test(target) || !ACCOUNT_PATTERN.test(account)) {
    throw new Error("Telegram destination is malformed");
  }
  await run(
    command,
    [
      "message", "send",
      "--channel", "telegram",
      "--account", account,
      "--target", target,
      "--message", text,
      "--json",
    ],
    SEND_TIMEOUT_MS,
  );
  return true;
}
