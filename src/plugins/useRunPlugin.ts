import { useCallback } from "react";
import { useUserActs } from "@/settings/userActs";
import type { PluginAction, Where } from "./ipc";
import { usePlugins } from "./pluginsStore";

/** Runs a change the user clicked, as theirs: what it switches on in the project then needs no approval. */
export function useRunPlugin() {
  const run = usePlugins((s) => s.run);
  const { runPlugin } = useUserActs();
  return useCallback((where: Where, action: PluginAction) => run(where, action, runPlugin), [run, runPlugin]);
}
