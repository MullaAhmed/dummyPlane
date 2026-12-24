import { logInfo } from "@/app/log";
import { subagentSettingsStore } from "@/app/subagentSettings";
import { loopsStore } from "@/loops/live";
import { pendingEvents } from "@/mission/events";
import { missionOf } from "@/mission/store";
import { hasUnsentInput } from "@/nodes/terminal/draft";
import { canResume } from "@/nodes/terminal/launch";
import { hasFocus, isLiveInRust, stopTerminal, touchedAgo, typedAgo } from "@/nodes/terminal/registry";
import { isAsleep } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { backgroundOf } from "@/store/backgroundTasks";
import { isManagerRecord, nodesStore, terminalOf, type NodeRecord } from "@/store/nodes";
import { subagentsStore } from "@/store/subagents";
import { isRestarting, isRunning, terminalStatusStore, waitForExit } from "@/store/terminalStatus";
import { wakeFinished, wakingUp } from "./finishedStop";
import { hasSpawnedAtWork, isLaunching } from "./spawnFamily";

/**
 * An agent idle for IDLE_STOP_DELAY_MS, with nothing running behind it, stops its process to free its memory: no
 * background task nor cron its last turn left running (Claude's `Stop` hook, `@/store/backgroundTasks`), no
 * subagent of Claude's own, no sub-agent it opened still at work. Its screen and conversation stay: a message
 * (message_agent, a Fleet's write), an expand or a click on its card starts it again on its own conversation
 * (`stoppedIdle`, read with `stoppedFinished` as asleep: `isAsleep`). Only Claude says what runs behind an idle turn:
 * another CLI's background shell is unknown, and unknown is never "none", so it runs on. "Stop idle agents" in
 * Settings turns it off.
 */

/** How long an agent rests at its prompt, untouched, before its process stops. */
export const IDLE_STOP_DELAY_MS = 10 * 60_000;

/** How often the agents are looked at: a stop comes between IDLE_STOP_DELAY_MS and this much later. */
export const IDLE_SWEEP_MS = 30_000;

/**
 * A terminal whose process may stop once idle: a Claude agent that can take its conversation up again. Never a
 * shell, a Claude the user started by hand in one, a one-shot command, a Remote Control session the user may follow
 * from their phone, a mission's Manager nor a role agent (their lines come from dummyPlane, which counts on them
 * running), and never one that manages: the Decider, or a Manager (`coordinator`).
 */
export function idleStoppable(record: NodeRecord | undefined): boolean {
  const payload = terminalOf(record);
  if (!payload || isManagerRecord(record) || payload.decider || payload.coordinator) return false;
  return payload.agent === "claude" && !payload.role && !payload.fromShell && !payload.oneShot && !payload.remoteControl && canResume(payload);
}

/** A member of a mission under way: its Manager hands it work and counts on its terminal (`@/mission`). */
function inMission(nodeId: string): boolean {
  return Object.values(nodesStore.getState().nodes).some((record) => {
    const mission = missionOf(record);
    return mission?.state === "en_cours" && mission.members.some((member) => member.nodeId === nodeId);
  });
}

/** The target of a loop that runs: the loop types into it on its trigger, and a stopped agent is no target. */
export function looped(nodeId: string): boolean {
  const { loops, runtime } = loopsStore.getState();
  return loops.some((loop) => runtime[loop.id]?.running === true && loop.targets.includes(nodeId));
}

/** Something runs behind it, or may: its last turn's background tasks and crons (unknown counts), subagents of either kind. */
function runsBehind(nodeId: string): boolean {
  const background = backgroundOf(nodeId);
  return background === undefined || background.running > 0 || (subagentsStore.getState().running[nodeId] ?? 0) > 0 || hasSpawnedAtWork(nodeId);
}

/** Something under way that its stop would cut, or someone at it. */
function busy(nodeId: string, now: number): boolean {
  return (
    isRestarting(nodeId) ||
    wakingUp(nodeId) !== undefined ||
    isLaunching(nodeId) ||
    pendingEvents(nodeId).length > 0 ||
    hasUnsentInput(nodeId, now) ||
    hasFocus(nodeId) ||
    touchedAgo(nodeId) < IDLE_STOP_DELAY_MS ||
    typedAgo(nodeId) < IDLE_STOP_DELAY_MS
  );
}

/** Whether the agent `nodeId` has rested idle past its time with nothing running behind it: its process may stop now. */
export function idleDue(nodeId: string, now = Date.now()): boolean {
  if (!subagentSettingsStore.getState().stopIdle) return false;
  const record = nodesStore.getState().nodes[nodeId];
  const payload = terminalOf(record);
  if (!payload || !idleStoppable(record) || isAsleep(payload) || nodesStore.getState().isClosed(nodeId)) return false;
  if (!isRunning(nodeId) && !isLiveInRust(nodeId)) return false;
  const { activities, under } = agentActivityStore.getState();
  const activity = activities[nodeId];
  // Idle only: a wait is the user's (a dialog holds it: `under`), and an agent that left its terminal runs nothing to stop.
  if (nodeId in under || activity?.activity !== "idle" || activity.left) return false;
  // Rested since its last turn: a turn a background task's end ran may leave it idle all along, but its end is told.
  const rested = Math.max(activity.since, backgroundOf(nodeId)?.at ?? 0);
  if (now - rested < IDLE_STOP_DELAY_MS) return false;
  return !runsBehind(nodeId) && !busy(nodeId, now) && !inMission(nodeId) && !looped(nodeId);
}

/** Stops it, marked before the kill: its exit is no crash, and its card says it sleeps. */
function stopIdle(nodeId: string) {
  nodesStore.getState().update(nodeId, { stoppedIdle: true });
  logInfo(`idle stop: ${nodeId} stopped after ${IDLE_STOP_DELAY_MS / 60_000} idle minutes with nothing running behind it`);
  stopTerminal(nodeId);
  // A process that would not stop runs on: it is no sleeping one.
  void waitForExit(nodeId).then(() => {
    if (isRunning(nodeId)) nodesStore.getState().update(nodeId, { stoppedIdle: undefined });
  });
}

/** Looks at every agent once: those due stop. */
export function sweepIdle(now = Date.now()) {
  for (const nodeId of Object.keys(nodesStore.getState().nodes)) if (idleDue(nodeId, now)) stopIdle(nodeId);
}

/**
 * For the app's life, installed at boot once the sessions alive in Rust are known: a sweep every IDLE_SWEEP_MS stops
 * the agents due. One that runs again is no longer asleep; a sleeping one the user expands starts again.
 */
export function installIdleStops(): () => void {
  const sweep = setInterval(() => sweepIdle(), IDLE_SWEEP_MS);
  const offNodes = nodesStore.subscribe((state, previous) => {
    for (const [nodeId, record] of Object.entries(state.nodes)) {
      const before = previous.nodes[nodeId];
      if (record === before) continue;
      const payload = terminalOf(record);
      // Expanded, it shows its conversation going on, not a stopped screen to resume by hand.
      if (terminalOf(before)?.minimized && !payload?.minimized && payload?.stoppedIdle && !isRunning(nodeId) && !isLiveInRust(nodeId)) void wakeFinished(nodeId);
    }
  });
  const offStatuses = terminalStatusStore.subscribe((state, previous) => {
    if (state.statuses === previous.statuses) return;
    for (const [nodeId, status] of Object.entries(state.statuses)) {
      const started = status.state === "running" && previous.statuses[nodeId]?.state !== "running";
      if (started && terminalOf(nodesStore.getState().nodes[nodeId])?.stoppedIdle) nodesStore.getState().update(nodeId, { stoppedIdle: undefined });
    }
  });
  return () => {
    clearInterval(sweep);
    offNodes();
    offStatuses();
  };
}
