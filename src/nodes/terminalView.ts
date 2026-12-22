import type { LaunchPermission, Permission } from "@/ipc/pty";
import type { ChatMode, TerminalPayload } from "./types";

/**
 * A chat in terminal view (`TerminalPayload.chatAside`): what its mode lets it do as a terminal under a chat. `permission`
 * is the app's word for it, what its sub-agents and its dialogs are held to (never `work`, full access on other CLIs);
 * `flag` is what its Claude starts with, the mode itself (P4, 2026-12-22: Claude takes `auto` and `plan` as they are).
 */
export const TERMINAL_PERMISSION = { asks: "ask", edits: "edits", auto: "edits", plan: "ask" } as const satisfies Record<ChatMode, Permission>;
const TERMINAL_FLAG = { asks: "ask", edits: "edits", auto: "auto", plan: "plan" } as const satisfies Record<ChatMode, LaunchPermission>;

/** The mode a chat in terminal view runs in: its chat's, `asks` when it had none. */
export const asideMode = (payload: TerminalPayload): ChatMode | undefined => (payload.chatAside ? (payload.chatAside.mode ?? "asks") : undefined);

/** The `--permission-mode` a launch of `payload` names: its chat's mode in terminal view, else `permission` as it was read. */
export function launchPermission(payload: TerminalPayload, permission: Permission | undefined): LaunchPermission | undefined {
  const mode = asideMode(payload);
  return mode ? TERMINAL_FLAG[mode] : permission;
}
