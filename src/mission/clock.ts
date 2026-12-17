import { toast } from "sonner";
import { messages } from "@/i18n";
import { checkBoards } from "@/kanban/boardWatch";
import { agentMessages } from "@/mcp/messages";
import { nodesStore } from "@/store/nodes";
import { isRunning } from "@/store/terminalStatus";
import { notify } from "./events";
import { checkStalls } from "./stalls";
import { budgetTargets } from "./flow";
import { checkPhases, waitsAtGate } from "./phases";
import { nearBudgets, overruns, remainingGlobal, windingDown, type Mission } from "./mission";
import { missionMessages } from "./messages";
import { agentState, isFleetClosed, missionOf, missionRunner, setMission, updateMember } from "./store";

/** How often the missions' clocks are read. */
export const CLOCK_MS = 15_000;

/**
 * The longest gap between two looks that still counts as a pause: a hidden window's timers run once a minute, which
 * is still dummyPlane running. A longer one (the machine asleep) is not a wait on the user: only this much is counted.
 */
export const MAX_LOOK_GAP_MS = 5 * 60_000;

/** Overruns whose line waits for a free fleet: not queued twice, and recorded as told only once typed. */
const waiting = new Set<string>();

/** When each mission's clock last looked: the time between two looks is what a pause adds. */
const lastLook = new Map<string, number>();

/** For tests: forget the looks. */
export function forgetLooks() {
  lastLook.clear();
  waiting.clear();
}

/**
 * Whether the whole mission only waits on the user: an agent of its team is held by a dialog (a permission, an expired
 * login), or the mission waits at a phase's gate (`./phases`), and none works, its runner included. The agents' budgets
 * do not run then: nobody could have used the time.
 */
export function onlyUserWaits(fleetId: string, mission: Mission): boolean {
  const open = mission.members.filter((m) => m.sentAt !== undefined && !m.report && !m.handedTo && !m.abandoned && isRunning(m.nodeId));
  const agents = [...open.map((m) => m.nodeId), missionRunner(fleetId)].filter((id) => isRunning(id));
  const states = agents.map((id) => agentState(id));
  return (open.some((m) => agentState(m.nodeId) === "attend") || waitsAtGate(mission)) && !states.includes("travaille");
}

/**
 * Adds the time since the last look to the budgets that only wait on the user: every agent's while the whole mission
 * does, and an agent's own while it is held by a dialog only the user answers (a permission, an expired login) whoever
 * else works: it could do nothing with the time, and the budget does not blame it for the person's delay.
 */
function countUserWait(fleetId: string, mission: Mission, now: number) {
  const last = lastLook.get(fleetId);
  lastLook.set(fleetId, now);
  const gap = last === undefined ? 0 : Math.min(now - last, MAX_LOOK_GAP_MS);
  if (gap <= 0 || mission.state !== "en_cours") return;
  const wholeWaits = onlyUserWaits(fleetId, mission);
  for (const m of mission.members) {
    if (m.sentAt === undefined || m.report || m.handedTo || m.abandoned) continue;
    if (!wholeWaits && !(isRunning(m.nodeId) && agentState(m.nodeId) === "attend")) continue;
    updateMember(fleetId, m.nodeId, { pausedMs: (m.pausedMs ?? 0) + gap });
  }
}

/** One look at every running mission's budgets; it never stops an agent. */
export function checkBudgets(now = Date.now()) {
  for (const [fleetId, record] of Object.entries(nodesStore.getState().nodes)) {
    const mission = missionOf(record);
    if (!mission || isFleetClosed(fleetId)) continue;
    countUserWait(fleetId, mission, now);
    // Its budgets as the time just counted left them: read again, not from the record taken before it.
    const counted = missionOf(nodesStore.getState().nodes[fleetId]) ?? mission;
    for (const near of nearBudgets(counted, now)) {
      const key = `${fleetId}:${near.nodeId}:near`;
      if (waiting.has(key) || !isRunning(near.nodeId)) continue;
      waiting.add(key);
      notify(missionRunner(fleetId), messages(agentMessages).lines.budgetNear(near.name, near.task, near.budget, near.left), () => {
        waiting.delete(key);
        updateMember(fleetId, near.nodeId, { nearTold: true });
      });
    }
    const found = overruns(counted, now);
    const lines = messages(agentMessages).lines;
    const said = messages(missionMessages);
    for (const overrun of found.members) {
      // The clock runs while dummyPlane is closed: a stopped agent's overrun is for its restart, not a burst of toasts.
      if (!isRunning(overrun.nodeId)) continue;
      const key = `${fleetId}:${overrun.nodeId}:${overrun.level}`;
      if (waiting.has(key)) continue;
      const before = mission.members.find((m) => m.nodeId === overrun.nodeId)?.overdue ?? 0;
      // Overnight a budget is a target and nobody is there: the morning report shows it. So is a fleet type's whose
      // budgets are targets (`budgetTargets`): its work's length was not known in advance.
      if (overrun.level === 2 && !budgetTargets(mission)) toast.warning(said.overBudgetTwice(overrun.name), { description: said.overBudgetTwiceNext(overrun.budget) });
      const told = () => {
        waiting.delete(key);
        const known = missionOf(nodesStore.getState().nodes[fleetId])?.members.find((m) => m.nodeId === overrun.nodeId)?.overdue;
        updateMember(fleetId, overrun.nodeId, { overdue: known === 2 ? 2 : overrun.level });
      };
      if (before < 1 && !waiting.has(`${fleetId}:${overrun.nodeId}:1`)) {
        // Recorded as told once typed: a line lost with the app is told again at the next start.
        waiting.add(key);
        const over = budgetTargets(mission) ? lines.targetOver : lines.budgetOver;
        notify(missionRunner(fleetId), over(overrun.name, overrun.task, overrun.budget), told);
      } else told();
    }
    if (mission.state === "en_cours" && !mission.windDownTold && !mission.globalOverdue && !found.global && windingDown(mission, now) && !waiting.has(`${fleetId}:windDown`)) {
      waiting.add(`${fleetId}:windDown`);
      notify(missionRunner(fleetId), lines.windDown(remainingGlobal(mission, now) ?? 0), () => {
        waiting.delete(`${fleetId}:windDown`);
        setMission(fleetId, { windDownTold: true });
      });
    }
    if (found.global && !waiting.has(`${fleetId}:global`)) {
      waiting.add(`${fleetId}:global`);
      notify(missionRunner(fleetId), lines.globalOver(mission.budgetMin ?? 0), () => {
        waiting.delete(`${fleetId}:global`);
        setMission(fleetId, { globalOverdue: true });
      });
    }
  }
}

/** For the app's whole life. */
export function installMissionClock(): () => void {
  const timer = setInterval(() => {
    checkBudgets();
    checkStalls();
    // After the stalls: an agent at its limit is known by then.
    checkBoards();
    // What no report nor merge moved on: a phase settled meanwhile (a card the user moved to Done) opens the next.
    checkPhases();
  }, CLOCK_MS);
  return () => clearInterval(timer);
}
