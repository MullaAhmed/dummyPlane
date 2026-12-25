import type { ReactNode } from "react";
import { Figures } from "@/components/Figures";
import { Check, TriangleAlert } from "lucide-react";
import { AGENTS } from "@/agents/catalog";
import { focusNode } from "@/canvas/focusNode";
import { BUDGET_COLOR } from "@/canvas/overlay/timeline";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { AgentDot } from "@/nodes/terminal/AgentDot";
import type { TerminalReportStatus } from "@/nodes/types";
import { openReview } from "@/review/reviewStore";
import { Hint, HintedButton } from "@/shell/buttons";
import { terminalOf, useNodes, type NodeRecord } from "@/store/nodes";
import { blockedMembers, questionOf } from "./decisions";
import { HandOffLine } from "./HandOffLine";
import { plannedTask } from "./lanes";
import { missionMessages } from "./messages";
import { budgetBar, budgetOf, budgetShownAsTarget, memberTime, type Member, type Mission, type PastTask, type Report, type ReportStatus } from "./mission";
import { modelLabel } from "./router";
import { countsMerged } from "./sharedGroups";
import { agentState } from "./store";
import { HINTED_WORD, TaskFacts, withoutCurrentPhase } from "./TaskFacts";

/** A member's report as its dot reads it: the word at the row's end and the dot say one thing. */
const DOT_REPORT: Record<ReportStatus, TerminalReportStatus> = { termine: "done", bloque: "blocked", echec: "failed" };

/**
 * An agent in its lane, on two lines: its dot, its name, its state word, its model, then its time and its diff at the
 * right end; under them its task, with the room of the first three, and its steps under the time. Each row of a lane is a
 * subgrid of one grid, so the words and the figures stand where they stood on the row above.
 */
const LANE_COLUMNS = "grid-cols-[auto_fit-content(6.5rem)_auto_minmax(0,1fr)_auto_2.25rem]";

/**
 * The same cells on one line, on a mission with no lane: the dot, the name (as wide as the longest, up to 6.5 rem), the
 * state word (fixed), the task (what is left, the one column that stretches), the steps, the model when a member has one,
 * the time and the diff. Everything that grows with a figure (steps, time, a "66 / 25 min over") stands right of the task,
 * so the state word keeps its place from one look to the next; the steps and the time hold the width of their usual
 * figures (audit 3 F-17).
 */
const FLAT_COLUMNS = "grid-cols-[auto_fit-content(6.5rem)_6rem_minmax(0,1fr)_minmax(5.5rem,auto)_minmax(5.5rem,auto)_auto]";
const FLAT_COLUMNS_MODEL = "grid-cols-[auto_fit-content(6.5rem)_6rem_minmax(0,1fr)_minmax(5.5rem,auto)_auto_minmax(5.5rem,auto)_auto]";

/** What a member's model column says: the model dummyPlane picked; for an agent of another CLI that was given none, that CLI's own default. */
function modelOf(member: Member, nodes: Readonly<Record<string, NodeRecord>>, t: typeof missionMessages): string {
  if (member.model) return modelLabel(member.model);
  const agent = terminalOf(nodes[member.nodeId])?.agent;
  return agent && agent !== "claude" && agent !== "shell" && agent !== "custom" ? t.modelDefault(AGENTS[agent].label) : "";
}

/**
 * Agents at work, a row each. `flat`: on a mission with no lane, one line a row. The caller follows the agents' activity,
 * their processes and the clock (`now`): a row only draws.
 */
export function AgentRows({ nodeId, mission, members, now, flat = false, labelledBy }: { nodeId: string; mission: Mission; members: readonly Member[]; now: number; flat?: boolean; labelledBy?: string }) {
  const t = useMessages(missionMessages);
  const nodes = useNodes((s) => s.nodes);
  if (members.length === 0) return null;
  // The model's column is there only when a member has one to say: a Generic team keeps the width for its task.
  const withModel = members.some((member) => modelOf(member, nodes, t) !== "");
  // The members that ask the person (reported blocked, not answered yet): the question stands under the row, not behind a hover.
  const asking = blockedMembers(mission, nodes);
  return (
    <ul aria-labelledby={labelledBy} className={cn("grid gap-x-1.5 gap-y-2", flat ? (withModel ? FLAT_COLUMNS_MODEL : FLAT_COLUMNS) : LANE_COLUMNS)}>
      {members.map((member) => (
        <AgentRow key={member.nodeId || member.name} nodeId={nodeId} mission={mission} member={member} nodes={nodes} now={now} flat={flat} withModel={withModel} asks={asking.includes(member)} />
      ))}
    </ul>
  );
}

function AgentRow(props: { nodeId: string; mission: Mission; member: Member; nodes: Readonly<Record<string, NodeRecord>>; now: number; flat: boolean; withModel: boolean; asks: boolean }) {
  const { nodeId, mission, member, nodes, now, flat, withModel, asks } = props;
  const t = useMessages(missionMessages);
  const steps = terminalOf(nodes[member.nodeId])?.steps ?? [];
  const done = steps.filter((s) => s.state === "fait").length;
  const state = agentState(member.nodeId);
  const planned = plannedTask(mission, member.task);
  const task = planned && withoutCurrentPhase(mission, planned);
  // Its own task handed on, and none taken since: it is free, and the row says where the task went.
  const handedOff = member.handedOff && member.abandoned && !member.report ? member.handedOff : undefined;
  const atRest = state === "inactif" || state === "arrêté";
  const merged = countsMerged(mission, member);
  // Why it stands still, in its own words: the question it asks the person, or what it says of a failure.
  const why = asks || (member.report?.status === "echec" && !member.abandoned && !member.handedTo) ? questionOf(member) : "";
  // In a lane, the tasks it finished are the lane's own list; a mission of before kept their titles alone.
  const finished = (member.done ?? []).filter((title) => flat || !member.past?.some((past) => past.task === title));
  const line = flat ? "col-span-full" : "col-start-2 -col-end-1";
  const timeCell = flat ? undefined : "col-start-5 row-start-1";
  return (
    <li data-member={member.name} className="col-span-full grid grid-cols-subgrid items-center gap-y-0.5">
      <AgentDot nodeId={member.nodeId} report={member.report && DOT_REPORT[member.report.status]} />
      <AgentName member={member} here={nodes[member.nodeId] !== undefined} />
      {/* The state word: an agent at rest or stopped that reported says its report (once), the rest say what they do. */}
      <span data-member-state className="truncate">
        {handedOff && atRest ? t.handOff.state : atRest && member.report ? <ReportWord report={member.report} merged={merged} /> : t.agent[state]}
      </span>
      {/* Its task, and the tasks it finished before this one that nothing else lists. */}
      <span className={cn("flex min-w-0 items-center gap-2", !flat && "col-start-2 col-end-5 row-start-2")}>
        {/* Cut at the column's end, its whole text the native title of what truncates (docs/design-system.md, Hints). */}
        <span data-member-task className={cn("min-w-0 truncate", !flat && !handedOff && !merged && "text-dp-text", !flat && merged && "text-dp-text-3")} title={member.task}>
          {member.task}
        </span>
        {finished.length > 0 && (
          <Hint label={t.finishedBefore(finished.join(", "))} side="bottom">
            {/* A tab stop, so the hint reaches the keyboard as well. */}
            <span data-finished tabIndex={0} className={cn("flex shrink-0 items-center gap-0.5 font-mono text-dp-text-3 tabular-nums", HINTED_WORD)}>
              <Check aria-hidden className="size-3.5" />
              {finished.length}
            </span>
          </Hint>
        )}
      </span>
      {/* The steps it went through, counted and named: a column of its own, a cell where it has none. */}
      {(flat || steps.length > 0) && (
        <span data-member-steps className={cn("justify-self-end text-dp-text-3", !flat && "col-start-5 -col-end-1 row-start-2")}>
          {steps.length > 0 && <Figures text={t.steps(done, steps.length)} />}
        </span>
      )}
      {(withModel || !flat) && (
        <span data-member-model className={cn("truncate text-dp-text-3", !flat && "col-start-4 row-start-1")}>
          {modelOf(member, nodes, t)}
        </span>
      )}
      {/* The time, right-aligned in its column; a cell stays where there is none, so the columns after it keep theirs. */}
      {member.handedTo ? (
        <span data-handed-to className={cn("justify-self-end", timeCell)}>
          → {member.handedTo}
        </span>
      ) : !handedOff && member.sentAt !== undefined && memberTime(mission, member, now) !== undefined ? (
        <BudgetTime spent={memberTime(mission, member, now)!} budget={budgetOf(member)} target={budgetShownAsTarget(mission)} className={timeCell} />
      ) : (
        <span className={timeCell} />
      )}
      <span className={cn("justify-self-end", !flat && "col-start-6 row-start-1")}>{!member.cleanedUp && <DiffButton member={member} />}</span>
      <TaskFacts nodeId={nodeId} task={task ?? {}} presetOnce laneSaid={!flat} className={line} />
      {handedOff ? (
        <HandOffLine direction="out" handoffs={[{ from: member.name, ...handedOff }]} className={line} />
      ) : (
        <HandOffLine mission={mission} direction="in" handoffs={planned?.handoffs} className={line} />
      )}
      {why && (
        <p {...(asks ? { "data-member-asks": "" } : { "data-member-why": "" })} className={cn(line, "truncate text-dp-text")} title={why}>
          {why}
        </p>
      )}
    </li>
  );
}

/** An agent's name: a press brings its terminal up, the keyboard in it. Its name alone once its terminal is gone. */
function AgentName({ member, here }: { member: Member; here: boolean }) {
  const t = useMessages(missionMessages);
  if (!here) return <span className="truncate font-medium text-dp-text">{member.name}</span>;
  return (
    <Hint label={t.lanes.show(member.name)} side="bottom">
      <button type="button" data-member-show aria-label={t.lanes.show(member.name)} onClick={() => focusNode(member.nodeId)} className={cn("min-w-0 truncate text-left font-medium text-dp-text hover:underline", HINTED_WORD)}>
        {member.name}
      </button>
    </Hint>
  );
}

/** Opens the review of an agent's work. An agent its merge closed has no worktree left to compare: its work is in the mission's branch. */
function DiffButton({ member }: { member: Member }) {
  const t = useMessages(missionMessages);
  return (
    // -my-1: its 24px box reaches out of the line, so the row keeps its height.
    <HintedButton hint={t.reviewTitle(member.name)} variant="ghost" size="xs" aria-label={t.reviewLabel(member.name)} onClick={() => openReview(member.nodeId)} className="-my-1 shrink-0 px-1.5 font-normal text-dp-text-2 hover:bg-dp-field">
      {t.diff}
    </HintedButton>
  );
}

/** A task one of a lane's agents is done with, on one line: how it ended, its title, who did it and in what time. */
function DoneRow({ report, merged, title, agent, time, children }: { report?: Pick<Report, "status" | "summary">; merged: boolean; title: string; agent: string; time?: string; children?: ReactNode }) {
  return (
    <li data-done={title} className="flex items-center gap-2">
      {report && <ReportWord report={report} merged={merged} quiet />}
      <span className="min-w-0 flex-1 truncate" title={title}>
        {title}
      </span>
      <span className="shrink-0 text-dp-text-3">{agent}</span>
      {time && (
        <span className="shrink-0 text-dp-text-3">
          <Figures text={time} />
        </span>
      )}
      {children}
    </li>
  );
}

/** A task an agent went through before its current one. */
export function PastRow({ member, past }: { member: Member; past: PastTask }) {
  const t = useMessages(missionMessages);
  return <DoneRow report={past} merged={past.merged} title={past.task} agent={member.name} time={t.spent(Math.floor(past.spentMin), past.budgetMin)} />;
}

/** The last task of an agent that left its lane: closed by its merge, off the task, or its task another's since. */
export function GoneRow({ mission, member, now }: { mission: Mission; member: Member; now: number }) {
  const t = useMessages(missionMessages);
  const nodes = useNodes((s) => s.nodes);
  const spent = member.handedTo || member.sentAt === undefined ? undefined : memberTime(mission, member, now);
  const model = modelOf(member, nodes, t);
  return (
    <DoneRow
      report={member.report}
      merged={countsMerged(mission, member)}
      title={member.task}
      agent={[member.handedTo ? `${member.name} → ${member.handedTo}` : member.name, model].filter(Boolean).join(" · ")}
      time={spent === undefined ? undefined : t.spent(Math.floor(spent), budgetOf(member))}
    >
      {!member.cleanedUp && nodes[member.nodeId] !== undefined && <DiffButton member={member} />}
    </DoneRow>
  );
}

/**
 * "done", "blocked": the agent's report in a word. Its summary, the agent's own account, is the word's hint, and
 * the word a tab stop, so the hint reaches the keyboard as well (as the finished count's does). `quiet`: in a list of
 * what is over, where "done" is the rule.
 */
function ReportWord({ report, merged, quiet = false }: { report: Pick<Report, "status" | "summary">; merged: boolean; quiet?: boolean }) {
  const t = useMessages(missionMessages);
  const word = (
    <span
      data-report={report.status}
      tabIndex={report.summary.trim() ? 0 : undefined}
      className={cn(
        "shrink-0",
        HINTED_WORD,
        // Blocked waits for the user and takes the wait tone, as its dot does; only a failure is red.
        report.status === "termine" ? (quiet ? "text-dp-text-3" : "text-dp-text") : report.status === "bloque" ? "text-dp-wait" : "text-dp-danger",
      )}
    >
      {t.report[report.status]}
      {merged ? t.merged : ""}
    </span>
  );
  return report.summary.trim() ? (
    <Hint label={report.summary} side="bottom">
      {word}
    </Hint>
  ) : (
    word
  );
}

/**
 * "6 / 20 min" in the quiet ink while it is within its budget, the wait colour past 80 %; past the budget a mark and the
 * word say so, in the danger colour ("66 / 25 min over": never the colour alone). "34 / 30 min target" in the quiet ink
 * where budgets are only targets. A member's time, unless it cannot be told (a mission ended before end times were kept).
 */
function BudgetTime({ spent, budget, target, className }: { spent: number; budget: number; target: boolean; className?: string }) {
  const t = useMessages(missionMessages);
  const { tone } = budgetBar(spent, budget, undefined, target);
  const minutes = Math.floor(spent);
  return (
    <span data-budget={tone} className={cn("shrink-0 justify-self-end", className)} style={{ color: BUDGET_COLOR[tone] }}>
      {tone === "over" && <TriangleAlert aria-hidden className="mr-1 inline size-3 align-[-1px]" />}
      <Figures text={target ? t.spentTarget(minutes, budget) : tone === "over" ? t.spentOver(minutes, budget) : t.spent(minutes, budget)} />
    </span>
  );
}
