/** Whether agents may use the browser for this chat, asked of the engine now. Unknown, for any reason, is no. */
import { readAgentBrowser } from "@/engine/browser/access";
import { firstShell, projectIn } from "@/engine/engine";
import { engineLink } from "@/engine/link";
import { workplaceOf } from "@/engine/workplace";
import { logError } from "@/lib/errorToast";
import { nodesStore, terminalOf } from "@/store/nodes";

export async function agentsMayBrowse(chatId: string): Promise<boolean> {
  const chat = terminalOf(nodesStore.getState().nodes[chatId]);
  const connection = engineLink.connection;
  if (!chat || !connection) return false;
  try {
    const { project } = await workplaceOf(chat.cwd);
    const id = projectIn(await firstShell(connection), project);
    return id !== undefined && (await readAgentBrowser(connection, id));
  } catch (error) {
    logError("the browser's switch was not read", error);
    return false;
  }
}
