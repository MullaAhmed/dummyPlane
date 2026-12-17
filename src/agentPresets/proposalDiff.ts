import type { AgentPreset, CarriedMcpServer } from "./types";

/**
 * What an agent's proposal changes, field by field (`./proposals.ts`), as its card in Settings › Agent presets shows
 * it: computed from the preset as it stands now, so the card shows what Apply would save. A new preset is set against
 * nothing: each field it sets is a row.
 */

export type ValueField = "name" | "description" | "agent" | "model" | "effort" | "permission";
export type ListField = "skills" | "plugins" | "mcpServers" | "subagents";

export type DiffRow =
  | { field: ValueField; now: string | null; proposed: string | null; looser?: true }
  | { field: ListField; added: string[]; removed: string[] }
  | { field: "carried"; added: CarriedMcpServer[]; removed: CarriedMcpServer[] }
  | { field: "instructions"; now: string; proposed: string };

/** How much a permission lets an agent do unasked: a preset with none inherits its parent's, counted as asking. */
const RANK: Record<string, number> = { ask: 0, edits: 1, work: 2 };
const rank = (permission: string | null) => (permission === null ? 0 : (RANK[permission] ?? 0));

const VALUE_FIELDS: readonly ValueField[] = ["name", "description", "agent", "model", "effort", "permission"];

/** A value field of a preset, none as null: a description left out is none. */
const valueOf = (preset: AgentPreset, field: ValueField): string | null => (field === "description" ? preset.description || null : preset[field]);
const LIST_FIELDS: readonly ListField[] = ["skills", "plugins", "mcpServers", "subagents"];

const serverKey = (s: CarriedMcpServer) => JSON.stringify([s.name, s.command, s.args, Object.entries(s.env).sort()]);

/** The rows of a proposal: `current` the preset now (undefined for a new one), `proposed` what Apply would save. */
export function proposalDiff(current: AgentPreset | undefined, proposed: AgentPreset): DiffRow[] {
  const rows: DiffRow[] = [];
  for (const field of VALUE_FIELDS) {
    const now = current ? valueOf(current, field) : null;
    const next = valueOf(proposed, field);
    // A new preset's row for each field it sets (its agent always: Claude is a choice too).
    if (current ? now === next : next === null) continue;
    rows.push(field === "permission" && rank(next) > rank(now) ? { field, now, proposed: next, looser: true } : { field, now, proposed: next });
  }
  for (const field of LIST_FIELDS) {
    const now = current ? current[field] : [];
    const added = proposed[field].filter((name) => !now.includes(name));
    const removed = now.filter((name) => !proposed[field].includes(name));
    if (added.length || removed.length) rows.push({ field, added, removed });
  }
  const nowServers = current?.carriedMcpServers ?? [];
  const nowKeys = new Set(nowServers.map(serverKey));
  const nextKeys = new Set(proposed.carriedMcpServers.map(serverKey));
  const added = proposed.carriedMcpServers.filter((s) => !nowKeys.has(serverKey(s)));
  const removed = nowServers.filter((s) => !nextKeys.has(serverKey(s)));
  if (added.length || removed.length) rows.push({ field: "carried", added, removed });
  const nowText = current?.instructions ?? "";
  if (nowText !== proposed.instructions) rows.push({ field: "instructions", now: nowText, proposed: proposed.instructions });
  return rows;
}
