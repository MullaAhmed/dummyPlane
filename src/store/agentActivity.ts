import { useMemo } from "react";
import { createStore, useStore } from "zustand";
import type { PendingDialog } from "@/agents/dialogs";
import type { StopBy } from "@/engine/stops";
import type { Activity, ActivityEvent } from "@/ipc/activity";
import { deciderHas, deciderWaitsStore, type DeciderWaitsState } from "./deciderWaits";
import { fleetDecisionsStore, type FleetDecision, type FleetDecisionKind } from "./fleetDecisions";
import { textQuestionsStore, type TextQuestion } from "./textQuestions";

export interface AgentActivity {
  activity: Activity;
  since: number;
  message?: string;
  /** A chat at rest whose last turn failed (`@/engine/agentState`): why, in the engine's words. Its pill reads Failed. */
  failed?: string;
  /** With `failed`: its first message never started a turn. */
  unstarted?: true;
  /** A chat at rest whose last turn was cut off (`@/engine/agentState`). Its pill reads Interrupted, or Stopped when the person did it (`stop`), with no alarm. */
  interrupted?: true;
  /** With `interrupted`: who asked for it. `someone`: a stop was asked for, and the chat was not read, so by whom is not known. Absent: nobody did. */
  stop?: StopBy | "someone";
  /** Claude exited and the terminal is back at its shell (Rust's `SessionEnd`). */
  left?: boolean;
  /** The dialog dummyPlane read on its screen that holds it (`hold`): what it waits on. */
  dialog?: PendingDialog;
  /** The decision its Fleet's panel asks of the person (`withDecisions`): only on the person's reading, never in the store. */
  decision?: FleetDecisionKind;
  /** A question its last reply ends on (`@/store/textQuestions`): only on the person's reading, its agent is at rest. */
  asks?: true;
  /**
   * A wait the Decider answers for the person (`@/store/deciderWaits`): on the person's reading only, where it reads as
   * at work with the Decider; the store keeps it waiting.
   */
  deciding?: true;
  /**
   * A wait dummyPlane keeps after a parent's or a Decider's pick left the rest of its dialog on the agent's screen
   * (`@/agents/dialogs` `keepWaiting`): held as a dialog holds a session from opening, which it is not (`heldByDialog`).
   */
  kept?: true;
}

interface AgentActivityState {
  activities: Record<string, AgentActivity>;
  /** One change computed by Rust. */
  apply: (event: ActivityEvent) => void;
  /** Rust's state when the webview (re)loads. */
  load: (events: readonly ActivityEvent[]) => void;
  remove: (nodeId: string) => void;
  /**
   * Rust's activity of the agents a dialog holds (`hold`), kept apart while it does: shown again once it lets go.
   * A key is here exactly while its agent is held.
   */
  under: Record<string, AgentActivity | undefined>;
  /**
   * An agent held by a dialog dummyPlane read on its screen before its session opened (`@/agents/dialogs`): it
   * waits, whatever Rust reads of its output meanwhile (before Claude's first hook, its output alone says working or
   * idle). Null lets go. Another dialog in a row keeps its place, as a new question does (`sameWait`).
   */
  hold: (nodeId: string, waiting: AgentActivity | null) => void;
}

/**
 * How far apart Rust's dates of one transition can fall: it converts the same
 * instant to the wall clock again for each event, which moves it a few ms.
 */
const SAME_WAIT_MS = 50;

/**
 * A new question during a wait is no transition: it only replaces the message
 * and the agent keeps its place. A later wait stays a transition, or an older
 * event could pass for newer than the `since` kept.
 */
function sameWait(held: AgentActivity, event: AgentActivity): boolean {
  return held.activity === "waiting" && event.activity === "waiting" && Math.abs(held.since - event.since) <= SAME_WAIT_MS;
}

/** What `event` makes of the activity held: itself, the same wait with a new message, or nothing (an older event). */
function following(held: AgentActivity | undefined, event: AgentActivity): AgentActivity | null {
  if (held && sameWait(held, event)) return { ...event, since: held.since };
  return held && held.since > event.since ? null : event;
}

export const agentActivityStore = createStore<AgentActivityState>()((set) => ({
  activities: {},
  under: {},
  // `since` dates each transition: an event older than the one held arrived out of order (two Rust threads
  // emit after releasing their lock) or is a startup snapshot overtaken by a live event, and is dropped.
  apply: ({ nodeId, ...event }) =>
    set((s) => {
      const held = nodeId in s.under;
      const next = following(held ? s.under[nodeId] : s.activities[nodeId], event);
      if (!next) return s;
      return held ? { under: { ...s.under, [nodeId]: next } } : { activities: { ...s.activities, [nodeId]: next } };
    }),
  load: (events) =>
    set((s) => {
      // Rust's list is the truth about which terminals run; for those, a newer live event wins.
      const activities: Record<string, AgentActivity> = {};
      for (const { nodeId, ...event } of events) {
        const held = nodeId in s.under ? s.under[nodeId] : s.activities[nodeId];
        activities[nodeId] = held && held.since > event.since ? held : event;
      }
      // A dialog still holds those of them that run: Rust's entry goes under it.
      const under: Record<string, AgentActivity | undefined> = {};
      for (const nodeId of Object.keys(s.under)) {
        if (!(nodeId in activities)) continue;
        under[nodeId] = activities[nodeId];
        activities[nodeId] = s.activities[nodeId];
      }
      return { activities, under };
    }),
  remove: (nodeId) =>
    set((s) => ({
      activities: Object.fromEntries(Object.entries(s.activities).filter(([id]) => id !== nodeId)),
      under: Object.fromEntries(Object.entries(s.under).filter(([id]) => id !== nodeId)),
    })),
  hold: (nodeId, waiting) =>
    set((s) => {
      const held = nodeId in s.under;
      if (waiting) {
        const shown = s.activities[nodeId];
        if (!held) return { under: { ...s.under, [nodeId]: shown }, activities: { ...s.activities, [nodeId]: waiting } };
        return { activities: { ...s.activities, [nodeId]: { ...waiting, since: shown?.since ?? waiting.since } } };
      }
      if (!held) return s;
      const { [nodeId]: rust, ...under } = s.under;
      const others = Object.fromEntries(Object.entries(s.activities).filter(([id]) => id !== nodeId));
      return { under, activities: rust ? { ...others, [nodeId]: rust } : others };
    }),
}));

/**
 * An agent's activity as the person reads it: a Fleet whose panel asks them a decision (`@/store/fleetDecisions`)
 * waits, whatever its terminal does (it may well rest at its prompt). A question on its screen stays what it waits on,
 * and a Fleet whose Claude exited (`left`) waits on nothing. A team member that reported blocked waits on the person
 * the same way, unless it works again (the person answered it): then it is at work.
 */
export function withDecision(activity: AgentActivity | undefined, decision: FleetDecision | undefined): AgentActivity | undefined {
  if (!decision || activity?.left || activity?.activity === "waiting") return activity;
  if (decision.kind === "blocked" && activity?.activity === "working") return activity;
  return { activity: "waiting", since: decision.since, ...(decision.message ? { message: decision.message } : {}), decision: decision.kind };
}

/**
 * `activity` as the person reads it when the agent's last reply asks them something: at rest it waits on them, though
 * nothing on its screen does. An autonomous agent's question is the Decider's; its plan is the person's all the same, and
 * is told as any wait is (no `asks`: `@/shell/askedAlert` tells the questions of last replies).
 */
export function withQuestion(activity: AgentActivity | undefined, ask: TextQuestion | undefined, autonomous: boolean): AgentActivity | undefined {
  if (!ask || (autonomous && !ask.plan) || activity?.activity !== "idle" || activity.left || activity.failed !== undefined || activity.interrupted) return activity;
  return { activity: "waiting", since: ask.since, message: ask.question, ...(ask.plan ? {} : { asks: true as const }) };
}

/** `activity` of `nodeId` as the person reads it while the Decider has its wait (`deciderHas`): at work with the Decider. */
export function withDecider(nodeId: string, activity: AgentActivity | undefined, waits: DeciderWaitsState): AgentActivity | undefined {
  return activity && deciderHas(nodeId, activity, waits) ? { ...activity, activity: "working", deciding: true } : activity;
}

/**
 * Every agent's activity as the person reads it (`withDecision`, then `withDecider`). The same object while none of the
 * stores changes.
 */
export function withDecisions(activities: Record<string, AgentActivity>, decisions: Record<string, FleetDecision>, waits?: DeciderWaitsState, asks: Readonly<Record<string, TextQuestion>> = {}): Record<string, AgentActivity> {
  const ids = Object.keys(decisions);
  const spared = waits ? Object.keys(waits.autonomous).filter((id) => deciderHas(id, activities[id], waits)) : [];
  const asking = Object.keys(asks);
  if (ids.length === 0 && spared.length === 0 && asking.length === 0) return activities;
  const shown = { ...activities };
  for (const id of asking) {
    const activity = withQuestion(activities[id], asks[id], waits?.autonomous[id] === true);
    if (activity) shown[id] = activity;
  }
  for (const id of ids) {
    const activity = withDecision(activities[id], decisions[id]);
    if (activity) shown[id] = activity;
  }
  for (const id of spared) shown[id] = withDecider(id, shown[id], waits!)!;
  return shown;
}

let read: { activities: Record<string, AgentActivity>; decisions: Record<string, FleetDecision>; waits: DeciderWaitsState; asks: Readonly<Record<string, TextQuestion>>; shown: Record<string, AgentActivity> } | null = null;

/**
 * The activities as the person reads them, now: what the counts, the waiting notice and the alerts read. What acts on
 * an agent's terminal (a line typed, a loop, a dialog answered) reads `agentActivityStore` itself: a Fleet that waits on
 * a decision still takes lines.
 */
export function personActivities(): Record<string, AgentActivity> {
  const { activities } = agentActivityStore.getState();
  const { decisions } = fleetDecisionsStore.getState();
  const waits = deciderWaitsStore.getState();
  const { asks } = textQuestionsStore.getState();
  if (read?.activities !== activities || read.decisions !== decisions || read.waits !== waits || read.asks !== asks) read = { activities, decisions, waits, asks, shown: withDecisions(activities, decisions, waits, asks) };
  return read.shown;
}

/**
 * An agent's activity as the person reads it (`withDecision`): its pill, its row, its frame. A blocked member's pill
 * says what its report says, Blocked, in the wait's tone: its wait counts everywhere else (`useActivities`) but is not
 * the pill's own word.
 */
export function useActivity(nodeId: string): AgentActivity | undefined {
  const activity = useStore(agentActivityStore, (s) => s.activities[nodeId]);
  const decision = useStore(fleetDecisionsStore, (s) => s.decisions[nodeId]);
  const ask = useStore(textQuestionsStore, (s) => s.asks[nodeId]);
  const autonomous = useStore(deciderWaitsStore, (s) => s.autonomous[nodeId]);
  const released = useStore(deciderWaitsStore, (s) => s.released[nodeId]);
  return useMemo(() => {
    const shown = withDecision(withQuestion(activity, ask, autonomous === true), decision?.kind === "blocked" ? undefined : decision);
    return withDecider(nodeId, shown, { autonomous: autonomous ? { [nodeId]: true } : {}, released: released === undefined ? {} : { [nodeId]: released }, turnsBack: {} });
  }, [nodeId, activity, decision, ask, autonomous, released]);
}

/** Every agent's activity as the person reads it (`withDecisions`, the Decider's waits too): the counts, the panel, the group labels. */
export function useActivities(): Record<string, AgentActivity> {
  const activities = useStore(agentActivityStore, (s) => s.activities);
  const decisions = useStore(fleetDecisionsStore, (s) => s.decisions);
  const waits = useStore(deciderWaitsStore);
  const asks = useStore(textQuestionsStore, (s) => s.asks);
  return useMemo(() => withDecisions(activities, decisions, waits, asks), [activities, decisions, waits, asks]);
}
