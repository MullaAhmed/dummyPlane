import { createStore } from "zustand";

/**
 * What the person is spared while the Decider answers for them (`@/autonomy`): an autonomous agent's wait is the
 * Decider's, and asks nothing of the person, until dummyPlane hands it back to them. Its waits read as at work with
 * the Decider in what speaks to the person (`@/store/agentActivity` `personActivities`): no notification, no waiting
 * notice nor chip, no trip to the agent, no wait colour. What acts on an agent's terminal reads the agents' own
 * activity, where it still waits.
 *
 * A wait goes back to the person (`released`) when it is theirs alone (a guard's prompt, a login, a folder to trust),
 * when the Decider cannot be opened, ends its turn or stops without having answered it, or after `HOLD_CAP_MS`. A
 * question an autonomous agent ended its turn on goes back the same way (`turnsBack`): its finish alert tells it then.
 */
export interface DeciderWaitsState {
  /** The autonomous agents, by node: kept by `@/autonomy/dispatch` from the nodes, so that reading this store needs no node. */
  autonomous: Readonly<Record<string, true>>;
  /** Waits handed back to the person, by agent: the `since` of the wait the Decider did not answer. */
  released: Readonly<Record<string, number>>;
  /** Questions of the end of a turn handed back to the person, by agent: the idle they were asked in, and their words. */
  turnsBack: Readonly<Record<string, { since: number; words: string }>>;
}

export const deciderWaitsStore = createStore<DeciderWaitsState>(() => ({ autonomous: {}, released: {}, turnsBack: {} }));

/** The wait `nodeId` began at `since` goes back to the person: what speaks to them shows it, and tells it once. */
export function releaseWait(nodeId: string, since: number) {
  if (deciderWaitsStore.getState().released[nodeId] === since) return;
  deciderWaitsStore.setState((s) => ({ released: { ...s.released, [nodeId]: since } }));
}

/** The question `nodeId` ended its turn on at `since` goes back to the person, with its words: its finish alert tells it. */
export function releaseTurn(nodeId: string, since: number, words: string) {
  if (deciderWaitsStore.getState().turnsBack[nodeId]?.since === since) return;
  deciderWaitsStore.setState((s) => ({ turnsBack: { ...s.turnsBack, [nodeId]: { since, words } } }));
}

/** `nodeId`'s wait or question is over (answered, or the agent works again): nothing of it is kept. */
export function forgetWaits(nodeId: string) {
  const { released, turnsBack } = deciderWaitsStore.getState();
  if (!(nodeId in released) && !(nodeId in turnsBack)) return;
  const { [nodeId]: _wait, ...restReleased } = released;
  const { [nodeId]: _turn, ...restTurns } = turnsBack;
  deciderWaitsStore.setState({ released: restReleased, turnsBack: restTurns });
}

/** Sets the autonomous agents, as the nodes say: the same object while they are the same. */
export function setAutonomous(ids: readonly string[]) {
  const current = deciderWaitsStore.getState().autonomous;
  const keys = Object.keys(current);
  if (keys.length === ids.length && ids.every((id) => current[id])) return;
  deciderWaitsStore.setState({ autonomous: Object.fromEntries(ids.map((id) => [id, true as const])) });
}

/**
 * Whether the person is spared `activity` of `nodeId`: a wait of an autonomous agent the Decider has, not handed back.
 * A Fleet's decision is the person's alone.
 */
export function deciderHas(nodeId: string, activity: { activity: string; since: number; decision?: unknown } | undefined, state: DeciderWaitsState): boolean {
  return activity?.activity === "waiting" && activity.decision === undefined && state.autonomous[nodeId] === true && state.released[nodeId] !== activity.since;
}
