import { createContext, useContext } from "react";
import { runPluginAction } from "@/plugins/ipc";
import { copyProjectSkill, writeProjectSkill } from "@/skills/ipc";

/**
 * What the user changes of a project's setup in Settings, as the screens call it. Plain by default: such a change then
 * waits for their approval. The app's root gives the ones that count as the user's own (`@/library/mine`) to what it
 * draws, and never by an import: Settings is reached from the agents' tools, which must not find them (docs/design/library.md,
 * "Why an agent cannot approve").
 */
export interface UserActs {
  writeSkill: typeof writeProjectSkill;
  copySkill: typeof copyProjectSkill;
  runPlugin: typeof runPluginAction;
}

export const UserActs = createContext<UserActs>({ writeSkill: writeProjectSkill, copySkill: copyProjectSkill, runPlugin: runPluginAction });

export const useUserActs = () => useContext(UserActs);
