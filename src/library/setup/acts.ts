import { createContext, useContext } from "react";
import type { Decide } from "../setupStore";

/**
 * The two decisions on what others wrote, as the screens call them. The app's root gives them to what it draws, never an
 * import: Settings holds the Library and is reached from the agents' tools, which must not find them
 * (docs/design/library.md, "Why an agent cannot approve"). Null: nothing here approves, and no button says so.
 */
export interface SetupActs {
  approve: Decide;
  startWithout: Decide;
}

export const SetupActs = createContext<SetupActs | null>(null);

export const useSetupActs = () => useContext(SetupActs);
