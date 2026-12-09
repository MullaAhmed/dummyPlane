import { can, cellOf, type Capability } from "@/agents/capabilities";
import type { AgentId } from "@/ipc/pty";

/**
 * The parts of a preset, each a row or a tab of its editor. A CLI takes a part where its capability cell is built
 * (`src/agents/capabilities.json`): the model, effort, permission and instructions cells, and `extras` for the three
 * lists of skills, plugins and MCP servers. Subagents and the servers a preset carries are Claude Code's own (its
 * `.claude` files and its `--mcp-config`): no other CLI has them.
 */
export const PRESET_PARTS = ["model", "effort", "permission", "skills", "plugins", "mcp", "agents", "carried", "instructions"] as const;
export type PresetPart = (typeof PRESET_PARTS)[number];

const CELL: Record<PresetPart, Capability | null> = {
  model: "model",
  effort: "effort",
  permission: "permission",
  skills: "extras",
  plugins: "extras",
  mcp: "extras",
  agents: null,
  carried: null,
  instructions: "instructions",
};

/** Whether a preset of `agent` has this part: its row or tab shows, and its launch reads it. */
export const presetTakes = (agent: AgentId, part: PresetPart): boolean => {
  const cell = CELL[part];
  return cell === null ? agent === "claude" : can(agent, cell);
};

/** One part a CLI does not take: the table's reason when it truly cannot, none while it is only not built yet. */
export interface PresetLack {
  part: PresetPart;
  why: string | null;
}

/** What a preset of `agent` cannot hold, in the editor's order: its fold reads it. */
export function presetLacks(agent: AgentId): PresetLack[] {
  return PRESET_PARTS.filter((part) => !presetTakes(agent, part)).map((part) => {
    const cell = CELL[part];
    const state = cell === null ? undefined : cellOf(agent, cell);
    return { part, why: state?.state === "limit" ? (state.why ?? null) : null };
  });
}
