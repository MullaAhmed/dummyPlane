/**
 * The commands of Claude's that a chat answers "isn't available in this environment" (2026-12-29, Claude 2.1.357) and
 * that the app has its own place for: typed in a chat's field, the app's opens instead, and nothing is sent. In both
 * views; a paired browser sends them as before, as these open windows of the app.
 */
import { requestUi } from "@/commands/uiRequests";
import { openLibrary } from "@/libraryPage/libraryPageStore";
import { openSettings } from "@/settings/settingsStore";
import { toastError } from "@/lib/errorToast";
import { messages } from "@/i18n";
import type { AppCommand } from "./appCommandText";
import { engineMessages } from "./messages";
import { whyNotSwitch } from "./switchConversation";

/** Opens what the app has for `command`, typed in chat `nodeId`. */
export function runAppCommand(nodeId: string, { name, words }: AppCommand): void {
  if (name === "config") return void openSettings();
  if (name === "plugin") return openLibrary("plugins");
  if (name === "skills") return openLibrary("skills");
  const why = whyNotSwitch(nodeId);
  if (why) return void toastError(messages(engineMessages).resume.failed, { error: why });
  requestUi({ kind: "openConversation", forChat: nodeId, ...(words ? { words } : {}) });
}
