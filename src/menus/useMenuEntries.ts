import { useMemo } from "react";
import { useAgents } from "@/agents/agentsStore";
import { listOf, useMenuLayouts, type ResolvedList } from "./menuLayout";
import type { MenuId } from "./menus";

/**
 * A list menu as the person arranged it: the pinned keys, each section's keys in their order, the hidden ones out. Read
 * again when the layout changes, and, for the ＋ menu, when the agents found on this machine do.
 */
export function useMenuEntries(id: MenuId): ResolvedList {
  const layouts = useMenuLayouts();
  const agents = useAgents((s) => s.agents);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => listOf(id, layouts), [id, layouts, agents]);
}
