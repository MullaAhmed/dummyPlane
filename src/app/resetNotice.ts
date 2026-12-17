import { toast } from "sonner";
import { messages } from "@/i18n";
import { onSettingKept } from "@/ipc/db";
import { appMessages } from "./messages";

/**
 * A saved list, by its key, in the words the user knows it by. The keys are those of the stores (`loops.list`,
 * `presets.teams`, `command.history.<project>`, `launch.folder.<project>`, `ui.notifications`,
 * `ui.workspaceOrder.<project>`, `agents.modelRouterLevels`); any other setting is "a saved setting".
 */
type List = "loops" | "presets" | "history" | "folders" | "notifications" | "order" | "levels";

function listOf(key: string): List | null {
  if (key === "loops.list") return "loops";
  if (key === "presets.teams") return "presets";
  if (key.startsWith("command.history.")) return "history";
  if (key.startsWith("launch.folder.")) return "folders";
  if (key === "ui.notifications") return "notifications";
  if (key.startsWith("ui.workspaceOrder.")) return "order";
  if (key === "agents.modelRouterLevels") return "levels";
  return null;
}

/** What the toast says of `key`: which saved list could not be read, and what stands in its place now. */
function noticeOf(key: string, some: boolean): { title: string; description: string } {
  const t = messages(appMessages).resetList;
  const list = listOf(key);
  if (!list) return { title: t.other, description: t.keptAgain };
  // The notification history has no "some": its old entries are dropped on purpose.
  if (some && list !== "notifications") return { title: t.some[list], description: t.keptOut };
  return { title: t[list], description: list === "order" || list === "levels" ? t.keptAgain : t.keptEmpty };
}

let installed = false;

/**
 * Says, once, when a write replaced a saved list that could not be read: which one, and where its old text is kept
 * in the settings, so that nothing it held is lost. Rust tells only the first time a text is kept
 * (`settings::set`), so a list is not told again after the next start. In the notification history like any popup.
 */
export function installResetNotice() {
  if (installed) return;
  installed = true;
  onSettingKept((key, aside, some) => {
    // The keys are the log's: the toast says it in words.
    console.warn(`saved setting ${key} could not be read: its old text is kept in the settings as ${aside}`);
    const { title, description } = noticeOf(key, some);
    toast.warning(title, { description });
  });
}
