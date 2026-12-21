import { createContext, useContext } from "react";
import type { Decide, TakeBack } from "../setupStore";

/**
 * The decisions on what others wrote, as the screens call them. The app's root gives them to what it draws, never an
 * import: Settings holds the Library and is reached from the agents' tools, which must not find them
 * (docs/design/library.md, "Why an agent cannot approve"). Null: nothing here approves, and no button says so.
 */
export interface SetupActs {
  approve: Decide;
  startWithout: Decide;
  /** Not a decision on one thing: all the person approved in the project, at once. */
  takeBack: TakeBack;
}

export const SetupActs = createContext<SetupActs | null>(null);

export const useSetupActs = () => useContext(SetupActs);
