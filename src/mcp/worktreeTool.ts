import { messages } from "@/i18n";
import { worktreeMake, worktreeWarm, type Warm } from "@/ipc/worktree";
import { nodesStore, terminalOf } from "@/store/nodes";
import { refused, said, type ToolResult } from "./agentTools";
import { agentMessages } from "./messages";
import { worktreeMessages } from "./worktreeMessages";

/*
 * make_worktree: a git worktree for an agent, of any CLI, in the one folder of its project's (`src-tauri/src/worktrees/home.rs`),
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
        rust: { type: "boolean", description: m.rust },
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
  const rust = args.rust ?? false;
  if (typeof rust !== "boolean") return refused(m.notBoolean);
  const agent = terminalOf(nodesStore.getState().nodes[nodeId]);
  if (!agent) return refused(messages(agentMessages).router.gone);
  try {
    const made = await worktreeMake(agent.cwd, nodeId, given.name, given.branch, given.base, rust);
    const copying = made.filling.reduce((sum, { bytes }) => sum + bytes, 0);
    // Said only in a project with Rust: the others hear nothing of it.
    const rustLine = !made.rust ? [] : copying > 0 ? [m.copying(copying)] : [m.rustCold];
    return said([m.made(made), ...rustLine].join("\n"));
  } catch (error) {
    return refused(error instanceof Error ? error.message : String(error));
  }
}

/*
 * warm_worktree: the main checkout's compiled Rust dependencies copied into a worktree of the agent's project that
 * this app made, before its first cargo command. A minute at most, then how long it still takes.
 */
export function warmWorktreeSpec() {
  const m = t().warm;
  return {
    name: "warm_worktree",
    description: m.description,
    inputSchema: { type: "object", properties: { worktree: { type: "string", description: m.worktree } } },
  };
}

/** What `warm_worktree` answers, in words. */
export function warmWords(warm: Warm): string {
  const m = t().warm;
  switch (warm.state) {
    case "noRust":
      return m.noRust;
    case "elsewhere":
      return m.elsewhere;
    case "present":
      return m.present;
    case "ready":
      return m.ready;
    case "copying":
      return m.copying(warm.bytes, warm.left);
    case "copied":
      return m.copied(warm.bytes);
    case "notCopied":
      return m.notCopied(warm.why);
  }
}

export async function warmWorktreeTool(nodeId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const m = t().warm;
  const worktree = args.worktree ?? undefined;
  if (worktree !== undefined && worktree !== null && typeof worktree !== "string") return refused(m.notText);
  const agent = terminalOf(nodesStore.getState().nodes[nodeId]);
  if (!agent) return refused(messages(agentMessages).router.gone);
  try {
    return said(warmWords(await worktreeWarm(agent.cwd, (worktree as string | null | undefined)?.trim() || undefined)));
  } catch (error) {
    return refused(error instanceof Error ? error.message : String(error));
  }
}
