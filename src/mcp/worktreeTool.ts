import { messages } from "@/i18n";
import { worktreeMake } from "@/ipc/worktree";
import { nodesStore, terminalOf } from "@/store/nodes";
import { refused, said, type ToolResult } from "./agentTools";
import { agentMessages } from "./messages";
import { worktreeMessages } from "./worktreeMessages";

/*
 * make_worktree: a git worktree for an agent, of any CLI, in the one folder of its project's (`<project>.worktrees`),
 * where the missions' are. An agent's only: a Fleet and a Manager do not work in the files.
 */

const t = () => messages(worktreeMessages);

export function makeWorktreeSpec() {
  const m = t();
  return {
    name: "make_worktree",
    description: m.description,
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", maxLength: 40, description: m.name },
        branch: { type: "string", description: m.branch },
        base: { type: "string", description: m.base },
      },
      required: ["name"],
    },
  };
}

export async function makeWorktreeTool(nodeId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const m = t();
  const given: Record<"name" | "branch" | "base", string | undefined> = { name: undefined, branch: undefined, base: undefined };
  for (const arg of ["name", "branch", "base"] as const) {
    const value = args[arg];
    if (value === undefined || value === null) continue;
    if (typeof value !== "string") return refused(m.notText(arg));
    given[arg] = value.trim() || undefined;
  }
  if (!given.name) return refused(m.nameMissing);
  const agent = terminalOf(nodesStore.getState().nodes[nodeId]);
  if (!agent) return refused(messages(agentMessages).router.gone);
  try {
    const made = await worktreeMake(agent.cwd, nodeId, given.name, given.branch, given.base);
    return said([m.made(made), ...made.filling.map(({ folder, bytes }) => m.filling(folder, bytes))].join("\n"));
  } catch (error) {
    return refused(error instanceof Error ? error.message : String(error));
  }
}
