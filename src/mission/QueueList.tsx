import { useStore } from "zustand";
import { useMessages } from "@/i18n";
import { useActivities } from "@/store/agentActivity";
import { terminalStatusStore } from "@/store/terminalStatus";
import { HandOffLine } from "./HandOffLine";
import { useMissionLive } from "./liveSignal";
import { missionMessages } from "./messages";
import type { Mission, QueuedTask } from "./mission";
import { holdHeading, phaseHoldOf, reasonsOf, TaskFacts, withoutCurrentPhase } from "./TaskFacts";

/**
 * Tasks no agent has taken yet, in the queue's order: the ones a phase not open holds stand under one heading each
 * ("After the Fix gate (4)"), the others first. `laneSaid`: under their lane's name, which their rows do not repeat.
 */
export function QueueList({ nodeId, mission, tasks, laneSaid = false }: { nodeId: string; mission: Mission; tasks: readonly QueuedTask[]; laneSaid?: boolean }) {
  const t = useMessages(missionMessages);
  // What holds a task (a group's merge, a phase) moves with the team and the seats held.
  useMissionLive();
  useActivities();
  useStore(terminalStatusStore, (s) => s.statuses);
  const free: QueuedTask[] = [];
  const held = new Map<string, QueuedTask[]>();
  for (const task of tasks) {
    const hold = phaseHoldOf(mission, task);
    if (!hold) {
      free.push(task);
      continue;
    }
    const key = `${hold.why}\n${hold.phase}\n${hold.after ?? ""}`;
    held.set(key, [...(held.get(key) ?? []), task]);
  }
  const rows = (list: readonly QueuedTask[], phaseSaid: boolean) => (
    <ol className="flex flex-col gap-1">
      {list.map((task) => (
        <QueueRow key={task.title} nodeId={nodeId} mission={mission} task={task} phaseSaid={phaseSaid} laneSaid={laneSaid} />
      ))}
    </ol>
  );
  return (
    <>
      {free.length > 0 && rows(free, false)}
      {[...held].map(([key, list]) => {
        const heading = holdHeading(phaseHoldOf(mission, list[0])!, laneSaid ? undefined : list.length, t);
        return (
          <section key={key} data-queue-group={heading} className="flex flex-col gap-1">
            <span className="text-dp-text-3">{heading}</span>
            {/* Its phase is the heading: the rows do not say it again. */}
            {rows(list, true)}
          </section>
        );
      })}
    </>
  );
}

/** The waiting tasks with no lane around them: under their count, "Not started" once the mission ended, as no agent will take them. */
export function QueueBox({ nodeId, mission, tasks }: { nodeId: string; mission: Mission; tasks: readonly QueuedTask[] }) {
  const t = useMessages(missionMessages);
  return (
    <div data-queue className="flex flex-col gap-1">
      <span className="font-medium text-dp-text">{mission.state === "terminee" ? t.notStarted(tasks.length) : t.queued(tasks.length)}</span>
      <QueueList nodeId={nodeId} mission={mission} tasks={tasks} />
    </div>
  );
}

/**
 * A waiting task: its title and its budget; then, where there is something to say, why it waits, its facts, and who
 * handed it over. In view in its lane before anything is opened, a word says what it is (`word`: queued, next, not
 * started). `next`: the first in line of a lane nobody is at work in, its phase said as a reason, and `why` when nothing
 * else holds it.
 */
export function QueueRow({ nodeId, mission, task, phaseSaid = false, laneSaid = false, next = false, word, why }: { nodeId: string; mission: Mission; task: QueuedTask; phaseSaid?: boolean; laneSaid?: boolean; next?: boolean; word?: string; why?: string }) {
  const t = useMessages(missionMessages);
  const reasons = reasonsOf(mission, task, t, next);
  const facts = phaseSaid || next ? { ...task, phase: undefined } : withoutCurrentPhase(mission, task);
  return (
    <li data-queued={task.title} className="flex flex-col gap-0.5">
      <div className="flex items-center gap-2">
        {word && <span className="shrink-0 text-dp-text-3">{word}</span>}
        <span className="min-w-0 truncate" title={task.title}>
          {task.title}
        </span>
        <span className="ml-auto shrink-0 font-mono text-dp-text-3 tabular-nums">
          {task.group ? `${task.group.name} · ` : ""}
          {task.budgetMin} {t.min}
        </span>
      </div>
      <TaskFacts nodeId={nodeId} task={facts} lead={reasons.length > 0 || !why ? reasons : [why]} presetOnce laneSaid={laneSaid} />
      <HandOffLine mission={mission} direction="in" handoffs={task.handoffs} waiting={mission.state === "en_cours"} />
    </li>
  );
}
