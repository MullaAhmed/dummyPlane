import type { Permission } from "@/ipc/pty";
import type { EffortLevel } from "@/mission/router";
import type { AgentPreset } from "../types";

/**
 * A role preset of the fleet type templates (src/fleetTypes/templates, docs/design/fleets.md): Claude with only the
 * skills it names on, and nothing else of the machine: no plugin, no installed or carried MCP server, no subagent.
 * dummyPlane's own server is always kept, so report, show_output and the board tools are there without being named.
 *
 * - Model: left to the router, so the role's level (or the sub-task's) picks it, as for every mission agent.
 * - Permission "work" for a role that runs commands (git, tests, a build, gh): a mission's agent runs unattended, and
 *   "edits" would ask at each command and hold the mission until the user answers. "edits" for a role that only reads
 *   and writes files (a report in a shared worktree, which dummyPlane commits): no shell at all. A mission's own rules
 *   still bind over either (no push; at night, what would ask is refused).
 * - Whether an agent commits is not written here: a preset serves several roles, and a role's isolation is the user's to
 *   change. The fleet type's playbook says it, and the Fleet writes it in each brief.
 * - Instructions in English, whatever the interface's language: they go into the agent's system prompt.
 */
export function rolePreset(
  name: string,
  kit: { effort: EffortLevel; permission: Permission; skills?: string[]; instructions: string },
): Omit<AgentPreset, "id"> {
  return {
    name,
    agent: "claude",
    model: null,
    effort: kit.effort,
    permission: kit.permission,
    skills: kit.skills ?? [],
    plugins: [],
    mcpServers: [],
    subagents: [],
    carriedMcpServers: [],
    instructions: kit.instructions,
  };
}

/** The line every report writer's instructions end their report part with: the commit rule is the brief's (see above). */
export const COMMIT_RULE = "Commit only when your brief says to: in a shared worktree you never commit, and dummyPlane commits what its agents wrote once the last of them reported.";
