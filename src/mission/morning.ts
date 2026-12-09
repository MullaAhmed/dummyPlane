import { memberTime, pastTask, remainingGlobal, sameName, type Member, type Mission, type PastTask, type QueuedTask, type ReportStatus } from "./mission";

const MINUTE = 60_000;

/** One task of the night; no status: still running at the end, or left by the Manager (no time then: it stopped when it was told). */
export interface MorningRow {
  task: string;
  agent: string;
  minutes?: number;
  budgetMin: number;
  branch: string;
  summary: string;
  merged: boolean;
  status?: ReportStatus;
}

export interface MorningReport {
  elapsedMin: number;
  awayMin: number | undefined;
  done: MorningRow[];
  failed: MorningRow[];
  unfinished: MorningRow[];
  /** The tasks the Manager took an agent off and put back nowhere (`drop_task`): not running, not in the queue. */
  left: MorningRow[];
  waiting: QueuedTask[];
  check: string[];
}

/** The night's outcome in figures, each counted once: what its headline says. */
export interface MorningFigures {
  done: number;
  failed: number;
  blocked: number;
  unfinished: number;
  left: number;
  waiting: number;
}

/** What the person does next, as the foot below offers it: land the work, stop what still runs, or clean up. */
export type MorningNext = { kind: "stop"; running: number } | { kind: "land"; target: string } | { kind: "clean" };

const row = (agent: string, past: PastTask): MorningRow => ({
  task: past.task,
  agent,
  minutes: Math.round(past.spentMin),
  budgetMin: past.budgetMin,
  branch: past.branch,
  summary: past.summary,
  merged: past.merged,
  status: past.status,
});

/** Every task a member went through, the current one last; a handed-over one is told by the next agent. */
function tasksOf(member: Member): PastTask[] {
  const past = member.past ?? [];
  return member.report && !member.handedTo ? [...past, pastTask(member, member.report)] : past;
}

/**
 * An agent the Manager took off its task before it reported (`requeue_task`, `drop_task`) is not running: its task is
 * back in the queue, which lists it, or dropped, which the report says once ("left"). One that reported is a task of the night.
 */
const leftBeforeReporting = (m: Member) => m.abandoned === true && !m.report && !m.handedTo;

/** What the user reads when they come back. */
export function morningReport(mission: Mission, now: number): MorningReport {
  const rows = mission.members.flatMap((m) => tasksOf(m).map((past) => row(m.name, past)));
  const running = mission.members.filter((m) => !m.report && !m.handedTo && !m.abandoned);
  const queued = mission.queue ?? [];
  const left = mission.members.filter(leftBeforeReporting).filter((m) => !queued.some((task) => sameName(task.title, m.task)));
  const checks = mission.members.flatMap((m) => tasksOf(m).flatMap((past) => (past.check ? [`${m.name} · ${past.task} : ${past.check}`] : [])));
  const end = mission.endedAt ?? now;
  return {
    elapsedMin: mission.startedAt === undefined ? 0 : Math.round((end - mission.startedAt) / MINUTE),
    awayMin: mission.budgetMin,
    done: rows.filter((r) => r.status === "termine"),
    failed: rows.filter((r) => r.status !== "termine"),
    unfinished: running.map((m) => ({
      task: m.task,
      agent: m.name,
      minutes: Math.round(memberTime(mission, m, end) ?? 0),
      budgetMin: m.budgetMin,
      branch: m.branch,
      summary: "",
      merged: false,
    })),
    left: left.map((m) => ({ task: m.task, agent: m.name, budgetMin: m.budgetMin, branch: m.branch, summary: "", merged: false })),
    waiting: queued,
    check: [...(mission.handChecks ?? []), ...checks],
  };
}

/** The figures of the night, a blocked report counted apart from a failed one. */
export function morningFigures(report: MorningReport): MorningFigures {
  return {
    done: report.done.length,
    failed: report.failed.filter((r) => r.status === "echec").length,
    blocked: report.failed.filter((r) => r.status === "bloque").length,
    unfinished: report.unfinished.length,
    left: report.left.length,
    waiting: report.waiting.length,
  };
}

/**
 * The one next step: a night whose time ran out and still open (agents at work, or tasks the team never took) asks to
 * stop the mission, or to let the agents finish; a mission whose Land the panel asks (`landAsked`: the target it asks
 * for, none while a phase is left), to land it; else to clean up once the report is read.
 */
export function morningNext(mission: Mission, report: MorningReport, landAsked?: string): MorningNext {
  if (mission.state === "en_cours") return { kind: "stop", running: report.unfinished.length };
  if (landAsked) return { kind: "land", target: landAsked };
  return { kind: "clean" };
}

/** A night that ended, or whose time ran out: a fleet that died must not hide what happened. */
export function morningShown(mission: Mission, now: number): boolean {
  if (!mission.overnight) return false;
  return mission.state === "terminee" || (mission.state === "en_cours" && remainingGlobal(mission, now) === 0);
}
