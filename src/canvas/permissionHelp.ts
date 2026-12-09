import { can } from "@/agents/capabilities";
import type { AgentId } from "@/ipc/pty";
import type { Permission } from "@/ipc/pty";

/** What a permission line needs of the canvas words: a CLI's three lines, the generic three, and the guard's. */
interface Words {
  pushBlocked: string;
  permissionHelp: Record<Permission, string>;
  permissionHelpBy: Record<string, Record<Permission, string>>;
}

/**
 * The line under a permission choice, in its CLI's words, ending with "git push blocked" only where its push guard is
 * built (`pushGuard`): a line never claims a guard that its CLI does not enforce.
 */
export function permissionHelpFor(t: Words, agent: AgentId | undefined): Record<Permission, string> {
  const base = (agent && t.permissionHelpBy[agent]) || t.permissionHelp;
  if (agent === undefined || !can(agent, "pushGuard")) return base;
  return { ask: `${base.ask} · ${t.pushBlocked}`, edits: `${base.edits} · ${t.pushBlocked}`, work: `${base.work} · ${t.pushBlocked}` };
}
