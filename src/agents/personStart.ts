import { projectOfWorkspace } from "@/agentPresets/launch";
import type { AgentId } from "@/ipc/pty";
import { workspaceFolder } from "@/store/workspaceFolder";
import { askBeforeStart, type FromBrowser, type StartPlace } from "./startQuestion";

/** The CLIs that load a project's setup by themselves, and so have a start that may ask. */
const PROGRAMS = ["claude", "codex", "gemini", "grok"] as const satisfies readonly StartPlace["program"][];
const programOf = (agent: AgentId) => PROGRAMS.find((program) => program === agent);

/**
 * Whether the agents the person starts, in `cwd` (the workspace's folder when left out), may start: false when they gave
 * up at the question on what others wrote in the project's setup. For the person's own launches alone, before anything is
 * placed, a Resume or a Restart by hand included (`nodes/terminal/restartByHand.ts`): an agent's, a mission's, an Undo and
 * a wake never ask. Those go without what waits, as Rust has them do whatever is answered here. `message`: the person's
 * message to a chat that would work without a check nobody decided on (`engine/undecided.ts`). `from`: the browser the
 * person asks it from, and nothing starts for one removed meanwhile.
 */
export async function personMayStart(workspaceId: string, agents: readonly AgentId[], cwd = workspaceFolder(workspaceId), { message = false, from }: { message?: boolean; from?: FromBrowser } = {}): Promise<boolean> {
  const projectId = projectOfWorkspace(workspaceId);
  if (!projectId) return !from || from.stays();
  for (const program of new Set(agents.map(programOf))) {
    if (program && (await askBeforeStart({ projectId, folder: cwd, program, ...(message ? { message } : {}), ...(from ? { browser: from.name } : {}) })) === "cancelled") return false;
  }
  return !from || from.stays();
}
