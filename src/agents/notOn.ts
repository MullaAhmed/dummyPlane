import { cellOf, hasPresets, isAgentCli, type Capability } from "./capabilities";
import type { AgentId } from "@/ipc/pty";

/** What a person looks for in a terminal's edit panel, in the order the fold lists it. */
export const NOT_ON_FEATURES = ["model", "effort", "permission", "resume", "remote", "usage", "extras", "presets", "deleteGuard"] as const;
export type NotOnFeature = (typeof NOT_ON_FEATURES)[number];

/** One feature the CLI lacks: its reason when it truly cannot (`limit`), none while it is only not built yet. */
export interface NotOn {
  feature: NotOnFeature;
  /** The table's `why`, as it is shown; null for a feature that is buildable, a probe or a preset trait still to do. */
  why: string | null;
}

/**
 * What `agent`'s CLI does not do with dummyPlane, from the table: a cell that is not built. A limit carries its reason; a
 * buildable or probe cell counts as "not yet", with none; a cell that does not apply (`na`) is left out. A bare terminal
 * (Shell, Custom) has no agent features to miss, so it lists none. Presets are a trait of the table, not a cell.
 */
export function notOn(agent: AgentId): NotOn[] {
  if (!isAgentCli(agent)) return [];
  const missing: NotOn[] = [];
  for (const feature of NOT_ON_FEATURES) {
    if (feature === "presets") {
      if (!hasPresets(agent)) missing.push({ feature, why: null });
      continue;
    }
    const cell = cellOf(agent, feature satisfies Capability);
    if (cell.state === "built" || cell.state === "na") continue;
    missing.push({ feature, why: cell.state === "limit" ? (cell.why ?? null) : null });
  }
  return missing;
}
