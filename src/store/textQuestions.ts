import { createStore } from "zustand";

/** A question an agent ended its turn on in its text, with no question tool: its CLI waits on nothing, the person is asked all the same. */
export interface TextQuestion {
  /** The sentence that asks, plain (`@/agents/asksPerson` `endsOnQuestion`). */
  question: string;
  /** What it stands in, as it was written: the paragraph, its options with it. */
  part: string;
  /** Since when it waits, in ms. */
  since: number;
  /** No question of its words: the plan it proposed is ready, which only the person takes (`@/chat/PlanReadyCard`). */
  plan?: true;
  /** The reply it ends (the plan): the same one is not asked again once the person put it aside. */
  key: string;
}

const KEPT = "dp.notQuestions";
/** Enough for the chats a person still has open: older ones are asked again at worst. */
const MOST_KEPT = 200;

function readAside(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEPT) ?? "[]");
    return Array.isArray(kept) ? kept.filter((one): one is string => typeof one === "string") : [];
  } catch {
    return [];
  }
}

/**
 * The questions asked in text, by agent. Apart from the agents' activity, as a Fleet's decisions are
 * (`./fleetDecisions`): there "waiting" also means that a dialog holds the agent and it takes no line, while this one is
 * at rest and any message reaches it. What speaks to the person reads both (`./agentActivity` `useActivities`).
 * Written by `@/agents/textQuestions`.
 */
export const textQuestionsStore = createStore<{ asks: Readonly<Record<string, TextQuestion>>; aside: readonly string[] }>(() => ({ asks: {}, aside: readAside() }));

export function setTextQuestion(nodeId: string, ask: TextQuestion | null) {
  const { asks, aside } = textQuestionsStore.getState();
  const wanted = ask && !aside.includes(ask.key) ? ask : null;
  const held = asks[nodeId];
  if (wanted ? held?.key === wanted.key && held.question === wanted.question : !held) return;
  const { [nodeId]: _gone, ...others } = asks;
  textQuestionsStore.setState({ asks: wanted ? { ...others, [nodeId]: wanted } : others });
}

/** The person says it is no question for them (or needs no answer): not asked again, after a restart either. */
export function putQuestionAside(nodeId: string) {
  const { asks, aside } = textQuestionsStore.getState();
  const held = asks[nodeId];
  if (!held) return;
  const { [nodeId]: _gone, ...others } = asks;
  const next = [...aside, held.key].slice(-MOST_KEPT);
  textQuestionsStore.setState({ asks: others, aside: next });
  try {
    localStorage.setItem(KEPT, JSON.stringify(next));
  } catch {
    // Kept for this session only.
  }
}
