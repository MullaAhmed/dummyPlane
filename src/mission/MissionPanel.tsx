import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Check, ChevronDown, Plus, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { InlineProblem } from "@/components/InlineProblem";
import { toastError } from "@/lib/errorToast";
import { GeneratedText } from "@/openui/GeneratedText";
import { useStore } from "zustand";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { boardChoices, chosenBoard, setMissionBoard } from "@/kanban/fleetBoards";
import { useCanvas } from "@/canvas/canvasStore";
import { focusNode } from "@/canvas/focusNode";
import { BUDGET_COLOR } from "@/canvas/overlay/timeline";
import { linkedAgents, NO_LINKS } from "@/agents/wires";
import { useMessages } from "@/i18n";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { useNow } from "@/lib/useNow";
import { StatusLine } from "@/nodes/foot/StatusLine";
import { AccentButton, Hint, HintedButton } from "@/shell/buttons";
import { AgentDot } from "@/nodes/terminal/AgentDot";
import type { DotState } from "@/nodes/terminal/StatusDot";
import type { TerminalReportStatus } from "@/nodes/types";
import { agentActivityStore, useActivities } from "@/store/agentActivity";
import { FLEET_CAPABLE } from "@/fleet/capable";
import { nodeNameOf, terminalOf, useNodes } from "@/store/nodes";
import { terminalStatusStore, useTerminalStatus } from "@/store/terminalStatus";
import { pillOf } from "@/nodes/terminal/pill";
import { openReview } from "@/review/reviewStore";
import { openSettings } from "@/settings/settingsStore";
import { AGENTS } from "@/agents/catalog";
import { uiStore, useUi } from "@/store/ui";
import { approveAmendment, changesOf, declineAmendment } from "./amendment";
import { planOf } from "./cleanedCounts";
import { cleanFromPanel } from "./cleanup";
import { launchMission } from "./launch";
import { answerLeftovers, askLeftovers, useLeftoversAsk, type LeftoversRequest } from "./leftovers";
import { blockedMembers, decisionOf, questionOf } from "./decisions";
import type { FleetDecisionKind } from "@/store/fleetDecisions";
import { FocusHome, keepFocusIn, useKeepFocus } from "./focusHome";
import { GoalField } from "./GoalField";
import { clearGoalSent, useGoalSent } from "./goalStore";
import { answerLand, landAgain, useLandRefusal, type LandRefusal } from "./land";
import { subTaskModel, teamAgent } from "./teamModel";
import { stopMissionAsked } from "@/nodes/fleet/stopAsked";
import { budgetBar, budgetOf, budgetShownAsTarget, MAX_AGENTS, memberTime, NEW_AGENT, nightMin, remainingGlobal, sameName, type LandRequest, type Member, type Mission, type MissionState, type QueuedTask, type Report, type SubTask } from "./mission";
import { missionMessages } from "./messages";
import { LIFT_PROPERTY, useFootLift } from "./footLift";
import { useKeepToastsOff } from "@/shell/toastLift";
import { morningShown } from "./morning";
import { READING } from "./reading";
import { NightSummary } from "./NightSummary";
import { MorningReportView } from "./MorningReportView";
import { OvernightDialog } from "./OvernightDialog";
import { useModelRouter } from "@/app/modelRouterSetting";
import { cliRouted, modelLabel } from "./router";
import { followRouter, setRouter, useRouterFollow, useRouterOn } from "./routerState";
import { agentStateOf } from "@/agents/agentState";
import { agentState, missionOf, setMission } from "./store";
import { useFleetType } from "@/fleetTypes/useFleetType";
import { typeMaxOf } from "./fleetType";
import { GatePrompt, PhaseStrip } from "./PhaseStrip";
import { GroupsView } from "./GroupsView";
import { ScratchLine } from "./ScratchLine";
import { CapsLine, holdHeading, holdOf, phaseHoldOf, sharedFact, TaskFacts, withoutCurrentPhase } from "./TaskFacts";
import { gateForUser, phasesLeft } from "./phases";
import { countsMerged } from "./sharedGroups";
import { useMissionLive } from "./liveSignal";

/** A number field of the panel: shadcn's Input at the panel's density, its figures aligned. */
const NUMBER = "h-7 w-16 px-1.5 text-xs tabular-nums md:text-xs";

/** A quiet action at the end of a line: its words end on the line's 12px edge, its padding in the line's. */
const LINE_ACTION = "-mr-2 font-normal text-dp-text-2 hover:text-dp-text aria-pressed:bg-dp-hover aria-pressed:text-dp-text";

/**
 * The mission as its dot shows it, the same signature as an agent's: resting
 * until a task comes, waiting on the user's go-ahead (the one state that asks
 * for them), at work, done.
 */
const MISSION_DOT: Record<MissionState, DotState> = {
  redaction: "idle",
  plan: "waiting",
  lancement: "working",
  en_cours: "working",
  terminee: "done",
};

/** The blocked questions the foot spells out at once; the others are counted. */
const MAX_BLOCKED_ASKED = 2;

/**
 * The team's columns, left to right: its dot, its name (as wide as the longest, up to 6.5 rem), its state word (fixed), its
 * task (what is left, the one column that stretches), its steps, the model when a member has one, the time and the diff.
 * Everything that grows with a figure (steps, time, a "66 / 25 min over") stands right of the task, so the state word keeps
 * its place from one look to the next; the steps and the time hold the width of their usual figures (audit 3 F-17).
 */
const TEAM_COLUMNS = "grid-cols-[auto_fit-content(6.5rem)_6rem_minmax(0,1fr)_minmax(5.5rem,auto)_minmax(5.5rem,auto)_auto]";
const TEAM_COLUMNS_MODEL = "grid-cols-[auto_fit-content(6.5rem)_6rem_minmax(0,1fr)_minmax(5.5rem,auto)_auto_minmax(5.5rem,auto)_auto]";

/** A member's report as its dot reads it: the word at the row's end and the dot say one thing. */
const DOT_REPORT: Record<Report["status"], TerminalReportStatus> = { termine: "done", bloque: "blocked", echec: "failed" };

/** Under the fleet's terminal: settings, plan and go-ahead, team, summary. */
export function MissionPanel({ nodeId }: { nodeId: string }) {
  const mission = useNodes((s) => missionOf(s.nodes[nodeId]));
  return mission ? <MissionView nodeId={nodeId} mission={mission} /> : null;
}

/**
 * The fleet's foot, built like an agent's (nodes/foot): a status line
 * first, where the mission stands, then what it needs at that moment. The
 * settings fold into one line that tells their values, so the terminal above,
 * where the task is written, keeps its height.
 */
function MissionView({ nodeId, mission }: { nodeId: string; mission: Mission }) {
  const t = useMessages(missionMessages);
  const now = useNow(60_000);
  const header = useRef<HTMLElement>(null);
  // No key typed on the status line reaches the canvas: Backspace on its button would delete the node.
  useNativeKeyDown(header, () => undefined);
  const setup = mission.state === "redaction" || mission.state === "plan";
  const running = mission.state === "en_cours" || mission.state === "terminee";
  const planning = mission.state === "plan" || mission.state === "lancement";
  const leftovers = useLeftoversAsk(nodeId);
  // The decision the panel waits on, as the waiting notice, the badge and Notifications read it (`decisionOf`): one source.
  const decision = decisionOf(mission, leftovers);
  // The team members that reported blocked and wait on the person's answer, by their node: the foot asks each question.
  const blockedIds = useNodes((s) => blockedMembers(mission, s.nodes).map((m) => m.nodeId).join("\n"));
  const blocked = useMemo(() => mission.members.filter((m) => blockedIds.split("\n").includes(m.nodeId)), [mission.members, blockedIds]);
  const refused = useLandRefusal(nodeId, mission);
  // As the question itself: nothing of Land while a phase is left (`land` refuses it too).
  const refusal = running && !phasesLeft(mission) ? refused : undefined;
  // A Fleet that cannot start (its tools are unavailable) has no terminal to write in: the foot says the header's word.
  const fleetStatus = useTerminalStatus(nodeId);
  const stuck = mission.state === "redaction" && fleetStatus.state === "error" ? pillOf(fleetStatus).label : undefined;
  const morning = morningShown(mission, now);
  // A Fleet with no goal asks for it in a field. While its own turn runs before any plan (the goal sent here, or typed in its
  // terminal) it is working, as its pill says, and the field is away; its turn over with no plan, the field is back.
  const goalSent = useGoalSent(nodeId);
  const activity = useStore(agentActivityStore, (s) => s.activities[nodeId]);
  const drafting = mission.state === "redaction" && !stuck && (goalSent || agentStateOf(fleetStatus, activity) === "working");
  const asksGoal = mission.state === "redaction" && !stuck && !decision && !drafting && mission.task === undefined;
  useEffect(() => {
    if (mission.state !== "redaction" || stuck) clearGoalSent(nodeId);
  }, [mission.state, stuck, nodeId]);
  const status = statusOf(mission, decision?.kind, refusal, t, stuck, morning, drafting);
  // A whole plan's phase at its gate, which the foot's GatePrompt opens: it stands whatever else is asked meanwhile.
  const gate = mission.state === "en_cours" && !mission.amendment ? gateForUser(mission) : null;
  const body = useRef<HTMLDivElement>(null);
  // Its rows and its actions (Launch the mission, Clean up, Stop): the toasts keep off the panel where it stands in view.
  const panel = useRef<HTMLElement>(null);
  const panelRef = useKeepToastsOff(panel);
  const keepFocus = useMemo(() => keepFocusIn(() => panel.current), []);
  return (
    <section
      ref={panelRef}
      data-mission={nodeId}
      // Its actions take a press whether or not the Fleet is the active node (canvas/liveControls.ts).
      data-node-chrome=""
      aria-label={t.title(mission.name ?? "")}
      className="flex max-h-[55%] shrink-0 flex-col border-t border-dp-line text-xs text-dp-text-2"
    >
      {/* The keyboard's home once an answer took its control away (`focusHome`): its keys stay off the canvas. */}
      <header ref={header} data-mission-status tabIndex={-1} className="shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset">
        <StatusLine
          dot={status.dot}
          // The words agree with the dot, which a screen reader does not hear.
          label={status.label}
          labelClassName="text-(length:--text-ui) font-medium"
          title={mission.error}
          facts={[mission.name, planning && mission.plan && planTotal(mission, t)]}
          end={
            <>
              {mission.overnight && <NightBadge mission={mission} now={now} />}
              {mission.branch && <span className="max-w-40 truncate font-mono text-dp-text-3">{mission.branch}</span>}
              {setup && !mission.overnight && !stuck && <NightButton nodeId={nodeId} />}
            </>
          }
        />
      </header>
      <div
        ref={body}
        data-mission-body
        // Shorter by what the foot rises, and the panel padded by it (MissionFoot): the body ends where the foot begins.
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-3 empty:hidden"
      >
        {/* No goal yet: the field comes first, where the person looks; the terminal above takes it too. */}
        {asksGoal && <GoalField nodeId={nodeId} keepFocus={keepFocus} />}
        {/* The changes the Fleet proposes come first while they wait: they are what the foot's question is about. */}
        {mission.state === "en_cours" && mission.amendment && <AmendmentView nodeId={nodeId} mission={mission} />}
        {/* The night's settings give way to its morning report. */}
        {mission.overnight && mission.state !== "terminee" && !morning && <NightSummary nodeId={nodeId} mission={mission} />}
        {/* The plan is what the go-ahead is about: it stands first, above the rows that set the team up. */}
        {planning && <PhaseStrip mission={mission} />}
        {mission.plan && planning && <Plan nodeId={nodeId} mission={mission} />}
        {/* A Fleet that cannot start has nothing to set up: the card over its terminal says why, and Try again. */}
        {setup && !stuck && <Setup nodeId={nodeId} mission={mission} />}
        {morning && <MorningReportView mission={mission} />}
        {running && (
          // Its lines stack at 28px, as the setup's do: who runs it, its scratch folder, its roles against their caps.
          <div className="flex flex-col empty:hidden">
            {mission.manager && <RunBy mission={mission} />}
            <ScratchLine nodeId={nodeId} mission={mission} />
            <CapsLine nodeId={nodeId} mission={mission} />
          </div>
        )}
        {running && <PhaseStrip mission={mission} />}
        {running && <Team nodeId={nodeId} mission={mission} />}
        {running && <GroupsView nodeId={nodeId} mission={mission} />}
        {mission.queue && mission.queue.length > 0 && <Queue nodeId={nodeId} mission={mission} />}
        {mission.state === "terminee" && <GeneratedText text={mission.summaryUi ?? mission.summary ?? ""} compact reading className="text-dp-text" />}
      </div>
      {/*
        Actions stay out of the scrolling body, so they are always visible. Each question stands here in one shape (its
        title, its lines, its answers at the right end, the accent last), then the mission's own row, its one action at
        the right: nothing to press at the foot's left, where the waiting notice stands over the canvas.
      */}
      <FocusHome.Provider value={keepFocus}>
        <MissionFoot nodeId={nodeId} body={body} panel={panel} opensAtEnd={mission.state === "en_cours" && !mission.amendment && !morning}>
          {/* A stuck team is the first thing to read: an agent reported blocked and asks the person. */}
          {blocked.length > 0 && <BlockedPrompt members={blocked} />}
          {/* Never Land while a phase is left: the mission is not over (`land` refuses it too). */}
          {mission.landing && running && !phasesLeft(mission) && <LandPrompt nodeId={nodeId} landing={mission.landing} />}
          {refusal && <LandRefused nodeId={nodeId} refusal={refusal} />}
          {gate && <GatePrompt nodeId={nodeId} mission={mission} />}
          {mission.state === "en_cours" && mission.amendment && <AmendmentPrompt nodeId={nodeId} mission={mission} />}
          {leftovers && <LeftoversPrompt nodeId={nodeId} ask={leftovers} />}
          {/* The go-ahead asks which board the mission runs on, when there is a choice: before its answers, as its other questions. */}
          {mission.state === "plan" && mission.plan && <BoardPick nodeId={nodeId} />}
          {/* Where the eye is when the go-ahead failed: above Launch, not under the plan. */}
          {mission.error && mission.state === "plan" && (
            <LaunchFailed nodeId={nodeId} error={mission.error} />
          )}
          {mission.plan && planning && <PlanActions nodeId={nodeId} mission={mission} />}
          {mission.state === "en_cours" && <RunningActions nodeId={nodeId} />}
          {mission.state === "terminee" && <SummaryActions nodeId={nodeId} />}
        </MissionFoot>
      </FocusHome.Provider>
    </section>
  );
}

/**
 * The status line's dot and words: an error first (the go-ahead did not start it), then the decision the panel waits on
 * (`decisionOf`, what the waiting notice says too), then a Land refused, then the mission's state; a stopped mission is
 * not Finished. A checkout the user must clear waits on them; a conflict or a git failure did not go through. A night
 * whose report shows says so (`morning`): "Morning report", not "In progress" with no time left, a stopped one apart.
 */
function statusOf(mission: Mission, decision: FleetDecisionKind | undefined, refusal: LandRefusal | undefined, t: typeof missionMessages, stuck?: string, morning = false, drafting = false): { dot: DotState; label: string } {
  if (mission.error) return { dot: "error", label: t.stateError };
  if (stuck) return { dot: "error", label: stuck };
  const waiting = (label: string) => ({ dot: "waiting" as const, label });
  switch (decision) {
    case "plan":
      return waiting(t.state.plan);
    case "changes":
      return waiting(t.amendment.state);
    case "gate": {
      const phase = gateForUser(mission);
      if (phase) return waiting(t.gate.state(phase.title));
      break;
    }
    case "land":
      if (mission.landing) return waiting(t.land.state(mission.landing.target));
      break;
    case "leftovers":
      return waiting(t.leftovers.state);
  }
  if (refusal) return { dot: refusal.kind === "dirty" ? "waiting" : "error", label: t.land.notLanded };
  if (mission.state === "terminee" && mission.stopped) return { dot: "stopped", label: t.stopped };
  if (morning) return { dot: MISSION_DOT[mission.state], label: t.morning.title };
  // Its own turn runs before any plan: the Fleet is working, in the pill's word.
  if (drafting && mission.state === "redaction") return { dot: "working", label: t.goal.working };
  return { dot: MISSION_DOT[mission.state], label: t.state[mission.state] };
}

/** "65 agent minutes" of a plan, and the night's length: a fact of its status line, out of the foot's left end. */
function planTotal(mission: Mission, t: typeof missionMessages): string {
  const total = (mission.plan ?? []).reduce((sum, s) => sum + s.budgetMin, 0);
  return t.total(total, nightMin(mission));
}

/**
 * The actions' row: when the node runs below the window, it rises until it stands above the command bar (footLift),
 * on the head's colour. Its own component, so a pan re-renders it alone.
 *
 * It rises by padding the panel at its foot: the body is shorter by as much, so the panel and the terminal above it
 * keep their heights, the foot stands where the body ends, no row of the body shows under or below it, and its last
 * rows (the plan's last task, the tasks a stopped mission never started) scroll up to the foot. A mission at
 * work opens at the end of its body, where the rows it runs are; a plan, and the changes proposed to it, open at
 * their top, which the question in the foot is about, and a body at its end goes back to its top as they arrive. A
 * body the user scrolled keeps its place.
 */
function MissionFoot({ nodeId, body, panel, opensAtEnd, children }: { nodeId: string; body: RefObject<HTMLDivElement | null>; panel: RefObject<HTMLElement | null>; opensAtEnd: boolean; children: ReactNode }) {
  const lift = useFootLift(nodeId, body);
  const was = useRef(0);
  const atEnd = useRef(opensAtEnd);
  // At every render, not only when the lift changes: what the body holds changes with the view still (a plan arriving).
  useLayoutEffect(() => {
    const element = body.current;
    if (!element) return;
    const risen = was.current === 0;
    was.current = lift;
    // What the foot asks arrived (the changes proposed to the waiting tasks): their list is the body's first part.
    const asked = atEnd.current && !opensAtEnd;
    atEnd.current = opensAtEnd;
    // Measured as it stands without the lift, before the screen is drawn: neither the panel nor the terminal sees the step.
    // Giving the height back would pull a body scrolled to its end back up: its place is kept.
    const scrolled = element.scrollTop;
    delete element.dataset.footLift;
    element.style.removeProperty(LIFT_PROPERTY);
    element.style.maxHeight = "";
    if (panel.current) panel.current.style.paddingBottom = "";
    if (lift <= 0) return;
    element.style.maxHeight = `${Math.max(element.clientHeight - lift, 0)}px`;
    element.style.setProperty(LIFT_PROPERTY, `${lift}px`);
    element.dataset.footLift = "";
    if (panel.current) panel.current.style.paddingBottom = `${lift}px`;
    element.scrollTop = asked ? 0 : opensAtEnd && risen && scrolled === 0 ? element.scrollHeight : scrolled;
  });
  return (
    <div data-mission-foot className="shrink-0 bg-dp-terminal-head empty:hidden">
      {children}
    </div>
  );
}

/**
 * Before the go-ahead: the team it can call on, the model router in plain view, and the other settings folded
 * into the line of their values. A night sets its own team size, so nothing is left to fold.
 */
function Setup({ nodeId, mission }: { nodeId: string; mission: Mission }) {
  const t = useMessages(missionMessages);
  const [open, setOpen] = useState(false);
  const grid = useId();
  const block = useRef<HTMLDivElement>(null);
  // No key typed in a field or on a button here reaches the canvas: Backspace would delete the node.
  useNativeKeyDown(block, () => undefined);
  const typeSet = useMaxSetByType(nodeId, mission);
  return (
    <div ref={block} className="flex flex-col">
      <TeamLink nodeId={nodeId} />
      <RouterRow nodeId={nodeId} />
      {!mission.overnight && (
        <>
          <Button
            type="button"
            variant="ghost"
            aria-expanded={open}
            aria-controls={grid}
            onClick={() => setOpen(!open)}
            // Its words on the body's edge, its hover surface out into the padding.
            className="-mx-2 h-7 justify-start gap-2 px-2 text-xs font-normal text-dp-text-2 hover:text-dp-text"
          >
            {t.settings}
            <span className="min-w-0 truncate text-dp-text-3 tabular-nums">
              {t.settingsSummary(mission.maxAgents)}
              {typeSet ? ` · ${t.setByType}` : ""}
            </span>
            <ChevronDown
              aria-hidden
              className={cn("ml-auto size-4 text-dp-text-3 transition-transform duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-none", open && "rotate-180")}
            />
          </Button>
          {open && <SettingsGrid id={grid} nodeId={nodeId} mission={mission} typeSet={typeSet} />}
        </>
      )}
    </div>
  );
}

/**
 * The model router, always in view: with it on, each sub-task's level picks its agent's model, so the user
 * must be able to see the switch without opening anything. It shows the router as it stands for the mission, the
 * Fleet's switch when set, else Settings' (`./routerState`); a Codex team takes the models Settings maps for Codex
 * (`teamModel`, launch.ts).
 */
function RouterRow({ nodeId }: { nodeId: string }) {
  const t = useMessages(missionMessages);
  const on = useRouterOn(nodeId);
  const follow = useRouterFollow(nodeId);
  const router = useId();
  // A team on a CLI with no model mapped by level has nothing to route: the switch is greyed, and Settings is one click away.
  const levels = useModelRouter((s) => s.levels);
  const cli = useNodes(() => teamAgent(nodeId));
  const unmapped = cli !== "claude" && !cliRouted(cli, levels);
  if (unmapped) {
    return (
      <div data-router-unmapped className="flex h-7 items-center gap-2">
        <Checkbox id={router} role="switch" aria-label={t.routerLabel} checked={false} disabled className="after:-inset-1" />
        <label htmlFor={router} className="text-dp-text-3">
          {t.routerLabel}
        </label>
        <Button type="button" variant="ghost" size="xs" onClick={() => void openSettings("agents")} className={cn(LINE_ACTION, "ml-auto")}>
          {t.routerUnmapped(AGENTS[cli].label)}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex h-7 items-center gap-2">
      <Checkbox
        id={router}
        role="switch"
        aria-label={t.routerLabel}
        checked={on}
        onCheckedChange={(checked) => setRouter(nodeId, checked === true)}
        className="after:-inset-1"
      />
      <Hint label={t.routerTitle} side="bottom">
        <label htmlFor={router} className="cursor-pointer">
          {t.routerLabel}
        </label>
      </Hint>
      {/* Only while the Fleet's switch is set: it unsets it, the mission follows Settings again. */}
      {follow && (
        <Button type="button" variant="ghost" size="xs" onClick={() => followRouter(nodeId)} className={cn(LINE_ACTION, "ml-auto")}>
          {t.routerFollow[follow]}
        </Button>
      )}
    </div>
  );
}

/** "2 Claude agents linked", and Link: the mode where each click on the canvas wires a group or an agent. */
function TeamLink({ nodeId }: { nodeId: string }) {
  const t = useMessages(missionMessages);
  const linking = useUi((s) => s.linking === nodeId);
  const links = useCanvas((s) => s.links[nodeId] ?? NO_LINKS);
  const frames = useCanvas((s) => s.frames);
  const agentIds = linkedAgents(links, frames).agentIds;
  const tooled = useNodes((s) => agentIds.filter((id) => FLEET_CAPABLE.includes(terminalOf(s.nodes[id])?.agent ?? "shell")).length);
  return (
    <div className="flex h-7 items-center gap-2">
      <span className="min-w-0 truncate tabular-nums">{t.linked(tooled)}</span>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        // Whose Link it is: the link layer passes a click on to the linker's own "Done" only (agents/LinkMode.tsx).
        data-link-toggle={nodeId}
        aria-pressed={linking}
        onClick={() => uiStore.getState().setLinking(linking ? null : nodeId)}
        className={cn("ml-auto", LINE_ACTION)}
      >
        {!linking && <Plus aria-hidden />}
        {linking ? t.done : t.link}
      </Button>
    </div>
  );
}

/**
 * Max active agents as the fleet type set it at the plan (`typeMaxActive`, propose_plan): nothing records that it did, so
 * it reads so while the mission's value is the type's, from the plan on (not a night's, whose dialog sets it). A change
 * of the user's takes the mark away.
 */
function useMaxSetByType(nodeId: string, mission: Mission): boolean {
  const { type } = useFleetType(nodeId);
  const typeMax = type ? typeMaxOf(type) : undefined;
  return typeMax !== undefined && mission.state !== "redaction" && !mission.overnight && mission.maxAgents === typeMax;
}

/** The settings the fold keeps, a label per row and every control on one line, all 28px tall (as the lines above). */
function SettingsGrid({ id, nodeId, mission, typeSet }: { id: string; nodeId: string; mission: Mission; typeSet: boolean }) {
  const t = useMessages(missionMessages);
  const agents = useId();
  return (
    <div id={id} className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-1 pt-1">
      {/* Named by its visible label (WCAG 2.5.3 label in name); the long phrasing is the label's hint. */}
      <Hint label={t.maxAgentsHint} side="bottom">
        <label htmlFor={agents}>{t.maxAgents}</label>
      </Hint>
      <div className="flex h-7 items-center">
        <Input
          id={agents}
          type="number"
          min={1}
          max={MAX_AGENTS}
          value={mission.maxAgents}
          onChange={(e) => {
            const count = Math.round(Number(e.target.value));
            if (count >= 1) setMission(nodeId, { maxAgents: Math.min(MAX_AGENTS, count) });
          }}
          className={NUMBER}
        />
        {typeSet && <span className="ml-2 text-dp-text-3">{t.setByType}</span>}
      </div>
    </div>
  );
}

/** "overnight", and once the team is at work, how long the night still runs. */
function NightBadge({ mission, now }: { mission: Mission; now: number }) {
  const t = useMessages(missionMessages);
  const left = mission.state === "en_cours" ? remainingGlobal(mission, now) : undefined;
  // The night's time is out: "0 min left" would tell nothing, its report says the rest.
  return <span className="font-mono text-dp-text-3 tabular-nums">{left === undefined || left <= 0 ? t.nightBadge : t.nightLeft(left)}</span>;
}

/** "Overnight run…": the other way to start a mission, at the end of its status line until it starts. */
function NightButton({ nodeId }: { nodeId: string }) {
  const t = useMessages(missionMessages);
  const [night, setNight] = useState(false);
  return (
    <>
      <Button type="button" variant="ghost" size="xs" onClick={() => setNight(true)} className={LINE_ACTION}>
        {t.nightButton}
      </Button>
      {night && <OvernightDialog nodeId={nodeId} open onOpenChange={setNight} />}
    </>
  );
}

/**
 * The model a sub-task's agent starts on at the go-ahead (`subTaskModel`): a linked agent's as its switch and model
 * stand, a new agent's as the mission's router does, Claude's levels or Settings' for a Codex team. It follows
 * Settings and the switches as they change.
 */
function TaskModel({ nodeId, mission, task }: { nodeId: string; mission: Mission; task: SubTask }) {
  useModelRouter((s) => s.on);
  useModelRouter((s) => s.levels);
  const model = useNodes(() => subTaskModel(nodeId, mission, task));
  return model ? <>{` · ${modelLabel(model)}`}</> : null;
}

function Plan({ nodeId, mission }: { nodeId: string; mission: Mission }) {
  const t = useMessages(missionMessages);
  const heading = useId();
  const plan = mission.plan ?? [];
  return (
    <section aria-labelledby={heading} className="flex flex-col gap-2">
      <h3 id={heading} className={READING}>
        {t.planHeading}
        <span className="ml-2 font-mono font-normal text-xs text-dp-text-3 tabular-nums">{t.planTasks(plan.length)}</span>
      </h3>
      {mission.task && <GeneratedText text={mission.task} compact reading />}
      <ol className="flex flex-col gap-1">
        {plan.map((task, i) => (
          <li key={i} className="rounded-md bg-dp-card px-2 py-1">
            <div className="flex items-center gap-2 text-dp-text">
              <span className="font-medium">{task.title}</span>
              {task.level && (
                <span className="shrink-0 text-dp-text-3">
                  {t.level[task.level]}
                  <TaskModel nodeId={nodeId} mission={mission} task={task} />
                </span>
              )}
              <span className="ml-auto shrink-0 font-mono text-dp-text-3 tabular-nums">
                {sameName(task.agent, NEW_AGENT) ? t.newAgent : task.agent}
                {task.group ? ` → ${task.group.name}` : ""} · {task.budgetMin} {t.min}
              </span>
            </div>
            <TaskFacts nodeId={nodeId} task={withoutCurrentPhase(mission, task)} />
            <p className="line-clamp-2">{task.brief}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Whether a task has facts of a typed mission (`TaskFacts`) to show on a line of their own. */
const hasFacts = (task: Pick<SubTask, "role" | "phase" | "preset"> | undefined, extra: readonly string[] = []) =>
  task?.role !== undefined || task?.phase !== undefined || task?.preset !== undefined || extra.some(Boolean);

/** The tasks no agent has taken yet (none will, once the mission ended); on a typed mission, a task's facts and what holds it on a line under it. */
function Queue({ nodeId, mission }: { nodeId: string; mission: Mission }) {
  const t = useMessages(missionMessages);
  // What holds a task (a role's seats, a group's merge) moves with the team and the seats held.
  useMissionLive();
  useActivities();
  useStore(terminalStatusStore, (s) => s.statuses);
  const queue = mission.queue ?? [];
  // The tasks a phase not open holds stand under one heading each ("After the Fix gate (4)"), the others first.
  const holds = queue.map((task) => phaseHoldOf(mission, task));
  const free = queue.filter((_, i) => !holds[i]);
  const groups: { key: string; heading: string; tasks: QueuedTask[] }[] = [];
  queue.forEach((task, i) => {
    const hold = holds[i];
    if (!hold) return;
    const key = `${hold.why}\n${hold.phase}\n${hold.after ?? ""}`;
    const group = groups.find((g) => g.key === key);
    if (group) group.tasks.push(task);
    else groups.push({ key, heading: "", tasks: [task] });
  });
  for (const group of groups) {
    const hold = phaseHoldOf(mission, group.tasks[0])!;
    group.heading = holdHeading(hold, group.tasks.length, t);
  }
  return (
    <div data-queue className="flex flex-col gap-1">
      {/* An ended mission's queue waits for nobody: no agent will take its tasks. */}
      <span className="font-medium text-dp-text">{mission.state === "terminee" ? t.notStarted(queue.length) : t.queued(queue.length)}</span>
      {free.length > 0 && (
        <ol className="flex flex-col gap-1">
          {free.map((task) => (
            <QueueRow key={task.title} nodeId={nodeId} mission={mission} task={task} />
          ))}
        </ol>
      )}
      {groups.map((group) => (
        <section key={group.key} data-queue-group={group.heading} className="flex flex-col gap-1">
          <span className="text-dp-text-3">{group.heading}</span>
          <ol className="flex flex-col gap-1">
            {group.tasks.map((task) => (
              // Its phase is the heading: the row does not say it again.
              <QueueRow key={task.title} nodeId={nodeId} mission={mission} task={task} phaseSaid />
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

function QueueRow({ nodeId, mission, task, phaseSaid = false }: { nodeId: string; mission: Mission; task: QueuedTask; phaseSaid?: boolean }) {
  const t = useMessages(missionMessages);
  const hold = holdOf(nodeId, mission, task, t);
  const facts = phaseSaid ? { ...task, phase: undefined } : withoutCurrentPhase(mission, task);
  const line = (
    <>
      <span className="min-w-0 truncate">{task.title}</span>
      {task.waitsFor && task.waitsFor.length > 0 && <span className="min-w-0 truncate text-dp-text-3">{t.waitsFor(task.waitsFor.join(", "))}</span>}
      <span className="ml-auto shrink-0 font-mono text-dp-text-3 tabular-nums">
        {task.group ? `${task.group.name} · ` : ""}
        {task.budgetMin} {t.min}
      </span>
    </>
  );
  // A Generic task without a preset keeps its one line, as before.
  if (!hasFacts(facts, [hold])) {
    return <li className="flex items-center gap-2 rounded-md bg-dp-card px-2 py-1">{line}</li>;
  }
  return (
    <li className="flex flex-col gap-0.5 rounded-md bg-dp-card px-2 py-1">
      <div className="flex items-center gap-2">{line}</div>
      <TaskFacts nodeId={nodeId} task={facts} lead={[hold]} presetOnce />
    </li>
  );
}

/**
 * The Fleet's proposed change to the waiting tasks, laid out as the first plan was: what the user asked as the Fleet
 * restated it, then the tasks it adds, edits and drops. First in the body while it waits; its question, and the only
 * way to apply it, stand in the foot (`AmendmentPrompt`).
 */
function AmendmentView({ nodeId, mission }: { nodeId: string; mission: Mission }) {
  const t = useMessages(missionMessages);
  const amendment = mission.amendment;
  if (!amendment) return null;
  const { added, edited, dropped } = changesOf(mission.queue ?? [], amendment);
  const groups = [
    { key: "added", title: t.amendment.added(added.length), tasks: added },
    { key: "edited", title: t.amendment.edited(edited.length), tasks: edited },
    { key: "dropped", title: t.amendment.dropped(dropped.length), tasks: dropped },
  ].filter((group) => group.tasks.length > 0);
  return (
    <div data-amendment className="flex flex-col gap-2">
      <GeneratedText text={amendment.task} compact />
      {groups.map((group) => (
        <div key={group.key} data-amendment-group={group.key} className="flex flex-col gap-1">
          <span className="text-dp-text-3">{group.title}</span>
          <ol className="flex flex-col gap-1">
            {group.tasks.map((task) => (
              <li key={task.title} className="rounded-md bg-dp-card px-2 py-1">
                <div className="flex items-center gap-2 text-dp-text">
                  <span className={cn("min-w-0 truncate font-medium", group.key === "dropped" && "line-through")}>{task.title}</span>
                  {task.level && <span className="shrink-0 text-dp-text-3">{t.level[task.level]}</span>}
                  <span className="ml-auto shrink-0 font-mono text-dp-text-3 tabular-nums">
                    {task.group ? `${task.group.name} · ` : ""}
                    {task.budgetMin} {t.min}
                  </span>
                </div>
                {group.key !== "dropped" && <TaskFacts nodeId={nodeId} task={task} />}
                {group.key !== "dropped" && <p className="line-clamp-2">{task.brief}</p>}
                {group.key !== "dropped" && task.waitsFor && task.waitsFor.length > 0 && <p className="text-dp-text-3">{t.waitsFor(task.waitsFor.join(", "))}</p>}
              </li>
            ))}
          </ol>
        </div>
      ))}
    </div>
  );
}

/**
 * The changes' question, in the foot as Land's and the gate's: what the Fleet proposes, the phase approving it opens,
 * then Decline and Apply at the right end. The list of changes is the body's first part (`AmendmentView`).
 */
function AmendmentPrompt({ nodeId, mission }: { nodeId: string; mission: Mission }) {
  const t = useMessages(missionMessages).amendment;
  const keepFocus = useKeepFocus();
  const opens = mission.amendment?.opens;
  return (
    <div data-mission-amendment role="group" aria-label={t.title} className="flex shrink-0 flex-col gap-1.5 border-t border-dp-line px-3 py-2">
      <p className={READING}>{t.title}</p>
      {/* Plan approval by phase: approving it is the next phase's gate answered. */}
      {opens && (
        <p data-amendment-opens className="text-dp-text">
          {t.opens(opens)}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Hint label={opens ? t.declineOpens(opens) : t.declineTitle}>
          <Button variant="ghost" size="sm" className="text-dp-text-2 hover:text-dp-text" onClick={() => keepFocus(() => declineAmendment(nodeId))}>
            {t.decline}
          </Button>
        </Hint>
        <Hint label={t.applyTitle}>
          <AccentButton size="sm" onClick={() => keepFocus(() => approveAmendment(nodeId))}>
            {opens ? t.applyOpens(opens) : t.apply}
          </AccentButton>
        </Hint>
      </div>
    </div>
  );
}

/**
 * The go-ahead's choice of board, in the foot's question shape (its title, its answer at the right end): the board wired
 * to the Fleet first, "New board" last. Nothing while there is nothing to choose (`boardChoices`): a mission with no board of
 * the kind makes its own, as before. The list follows the canvas as it stands, a board wired or renamed meanwhile included.
 */
function BoardPick({ nodeId }: { nodeId: string }) {
  const t = useMessages(missionMessages);
  const block = useRef<HTMLDivElement>(null);
  // No key typed on the choice reaches the canvas: Backspace would delete the node.
  useNativeKeyDown(block, () => undefined);
  useNodes(() => boardChoices(nodeId).map((choice) => `${choice.id}:${choice.title}`).join("|"));
  useCanvas((s) => s.links[nodeId]);
  const choices = boardChoices(nodeId);
  if (choices.length < 2) return null;
  const chosen = chosenBoard(nodeId);
  return (
    <div ref={block} data-mission-board role="group" aria-label={t.runOnBoard} className="flex shrink-0 items-center gap-2 border-t border-dp-line px-3 py-2">
      <p className={READING}>{t.runOnBoard}</p>
      <Select value={chosen} onValueChange={(next) => next !== chosen && setMissionBoard(nodeId, next)}>
        <SelectTrigger size="sm" aria-label={t.runOnBoard} className="ml-auto h-7 max-w-56 min-w-0 text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {choices.map((choice) => (
            <SelectItem key={choice.id} value={choice.id}>
              {choice.title}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** The go-ahead: "Launch the mission" at the right end, its total on the status line, out of the waiting notice's corner. */
function PlanActions({ nodeId, mission }: { nodeId: string; mission: Mission }) {
  const t = useMessages(missionMessages);
  const keepFocus = useKeepFocus();
  const launching = mission.state === "lancement";
  return (
    <footer data-mission-actions className="flex shrink-0 items-center justify-end gap-2 border-t border-dp-line px-3 py-2">
      <AccentButton size="sm" disabled={launching} onClick={() => keepFocus(() => launchMission(nodeId))}>
        {launching ? t.launching : t.launch}
      </AccentButton>
    </footer>
  );
}

/**
 * Who runs the team, and where its cards are: the Manager under the board, each a click away. The team's rows
 * below say who does which task. A mission run the old way has no such line: its Fleet runs it.
 */
function RunBy({ mission }: { mission: Mission }) {
  const t = useMessages(missionMessages);
  const manager = mission.manager;
  const board = mission.board;
  const name = useNodes((s) => (manager ? nodeNameOf(s.nodes[manager]) : "")) || t.showManager;
  const managerHere = useNodes((s) => (manager ? s.nodes[manager] !== undefined : false));
  const boardHere = useNodes((s) => (board ? s.nodes[board] !== undefined : false));
  return (
    <div data-run-by className="flex h-7 items-center gap-2">
      <span className="min-w-0 truncate">{t.runBy(name)}</span>
      {manager && managerHere && (
        <HintedButton hint={t.showManagerTitle(name)} variant="ghost" size="xs" onClick={() => focusNode(manager)} className={cn("ml-auto", LINE_ACTION)}>
          {t.showManager}
        </HintedButton>
      )}
      {board && boardHere && (
        <HintedButton hint={t.showBoardTitle} variant="ghost" size="xs" onClick={() => focusNode(board)} className={cn(!(manager && managerHere) && "ml-auto", LINE_ACTION)}>
          {t.showBoard}
        </HintedButton>
      )}
    </div>
  );
}

function Team({ nodeId, mission }: { nodeId: string; mission: Mission }) {
  const t = useMessages(missionMessages);
  const members = mission.members;
  // The agents' states follow their activity and their processes; their times, the clock.
  useActivities();
  const now = useNow(15_000);
  useStore(terminalStatusStore, (s) => s.statuses);
  const nodes = useNodes((s) => s.nodes);
  // A member that asks the person (its report is blocked): the first line of its question stands under its row, not behind a hover.
  const asking = new Set(blockedMembers(mission, nodes).map((m) => m.nodeId));
  // What a member's model column says: the model dummyPlane picked; for an agent of another CLI that was given none, that CLI's own default.
  const modelOf = (member: Mission["members"][number]): string => {
    if (member.model) return modelLabel(member.model);
    const agent = terminalOf(nodes[member.nodeId])?.agent;
    return agent && agent !== "claude" && agent !== "shell" && agent !== "custom" ? t.modelDefault(AGENTS[agent].label) : "";
  };
  // The model's column is there only when a member has one to say: a Generic team keeps the width for its task.
  const withModel = members.some((m) => modelOf(m) !== "");
  return (
    // One grid for the whole team, each row a subgrid of it: the state word, the model and the time stand where they stood on the row above.
    <ul className={cn("grid gap-x-1.5 gap-y-1", withModel ? TEAM_COLUMNS_MODEL : TEAM_COLUMNS)}>
      {members.map((member) => {
        const steps = terminalOf(nodes[member.nodeId])?.steps ?? [];
        const done = steps.filter((s) => s.state === "fait").length;
        const state = agentState(member.nodeId);
        // Its task as planned (a typed mission's role, phase and preset), and its shared worktree.
        const planned = mission.plan?.find((one) => one.title === member.task);
        const task = planned && withoutCurrentPhase(mission, planned);
        const shared = sharedFact(mission, member, t);
        const asked = asking.has(member.nodeId) ? questionOf(member) : "";
        return (
          <li key={member.nodeId || member.name} data-member={member.name} className="col-span-full grid grid-cols-subgrid items-center rounded-md bg-dp-card px-2 py-1">
            <AgentDot nodeId={member.nodeId} report={member.report && DOT_REPORT[member.report.status]} />
            <span className="truncate font-medium text-dp-text">{member.name}</span>
            {/* The state word, in its own column: an agent at rest or stopped that reported says its report (once), the rest say what they do. */}
            <span data-member-state className="truncate">
              {(state === "inactif" || state === "arrêté") && member.report ? <ReportWord report={member.report} merged={countsMerged(mission, member)} /> : t.agent[state]}
            </span>
            {/* Its task, and the tasks it finished before this one. */}
            <span className="flex min-w-0 items-center gap-2">
              {/* Cut at the column's end, its whole text the native title of what truncates (docs/design-system.md, Hints). */}
              <span className="min-w-0 truncate" title={member.task}>
                {member.task}
              </span>
              {member.done && member.done.length > 0 && (
                <Hint label={t.finishedBefore(member.done.join(", "))} side="bottom">
                  {/* A tab stop, so the hint reaches the keyboard as well. */}
                  <span
                    data-finished
                    tabIndex={0}
                    className="flex shrink-0 items-center gap-0.5 rounded-sm font-mono text-dp-text-3 tabular-nums focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none"
                  >
                    <Check aria-hidden className="size-3.5" />
                    {member.done.length}
                  </span>
                </Hint>
              )}
            </span>
            {/* The steps it went through, counted and named: a column of its own, a cell where it has none. */}
            <span className="justify-self-end font-mono text-dp-text-3 tabular-nums">{steps.length > 0 ? t.steps(done, steps.length) : ""}</span>
            {withModel && (
              <span data-member-model className="truncate text-dp-text-3">
                {modelOf(member)}
              </span>
            )}
            {/* The time, right-aligned in its column; a cell stays where there is none, so the columns after it keep theirs. */}
            {member.handedTo ? (
              <span className="justify-self-end">→ {member.handedTo}</span>
            ) : member.handedOff && member.abandoned && !member.report ? (
              // Its own task handed to another lane (`hand_off` own): its clock stops, the lane it went to stands in its place.
              <span data-handed-off className="justify-self-end truncate">
                → {member.handedOff.to}
              </span>
            ) : member.sentAt !== undefined && memberTime(mission, member, now) !== undefined ? (
              <BudgetTime spent={memberTime(mission, member, now)!} budget={budgetOf(member)} target={budgetShownAsTarget(mission)} />
            ) : (
              <span />
            )}
            {/* -my-1: its 24px box reaches into the row's padding, so the row keeps its height. An agent its merge
                closed has no worktree left to compare: its work is in the mission's branch. */}
            <span className="justify-self-end">
              {!member.cleanedUp && (
                <HintedButton
                  hint={t.reviewTitle(member.name)}
                  variant="ghost"
                  size="xs"
                  aria-label={t.reviewLabel(member.name)}
                  onClick={() => openReview(member.nodeId)}
                  className="-my-1 shrink-0 px-1.5 font-normal text-dp-text-2 hover:bg-dp-field"
                >
                  {t.diff}
                </HintedButton>
              )}
            </span>
            {hasFacts(task, [shared]) && (
              <div className="col-span-full">
                <TaskFacts nodeId={nodeId} task={task ?? {}} extra={[shared]} presetOnce />
              </div>
            )}
            {asked && (
              <p data-member-asks className="col-span-full truncate text-dp-text">
                {asked}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * "done", "blocked": the agent's report in a word. Its summary, the agent's own account, is the word's hint, and
 * the word a tab stop, so the hint reaches the keyboard as well (as the finished count's does).
 */
function ReportWord({ report, merged }: { report: Report; merged: boolean }) {
  const t = useMessages(missionMessages);
  const word = (
    <span
      data-report={report.status}
      tabIndex={report.summary.trim() ? 0 : undefined}
      className={cn(
        "shrink-0 rounded-sm focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none",
        // Blocked waits for the user and takes the wait tone, as its dot does; only a failure is red.
        report.status === "termine" ? "text-dp-text" : report.status === "bloque" ? "text-dp-wait" : "text-dp-danger",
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
function BudgetTime({ spent, budget, target }: { spent: number; budget: number; target: boolean }) {
  const t = useMessages(missionMessages);
  const { tone } = budgetBar(spent, budget, undefined, target);
  const minutes = Math.floor(spent);
  return (
    <span data-budget={tone} className="shrink-0 justify-self-end font-mono tabular-nums" style={{ color: BUDGET_COLOR[tone] }}>
      {tone === "over" && <TriangleAlert aria-hidden className="mr-1 inline size-3 align-[-1px]" />}
      {target ? t.spentTarget(minutes, budget) : tone === "over" ? t.spentOver(minutes, budget) : t.spent(minutes, budget)}
    </span>
  );
}

/**
 * "Stop the mission", where "Clean up the mission" stands once it is over: the user's own stop, as the Fleet's
 * stop_mission (`stopMission`). It asks first, saying what stopping does. Ended meanwhile (the Fleet finished or
 * stopped it), a yes does nothing.
 */
function RunningActions({ nodeId }: { nodeId: string }) {
  const t = useMessages(missionMessages);
  return (
    <footer data-mission-actions className="flex shrink-0 items-center justify-end gap-2 border-t border-dp-line px-3 py-2">
      <Button variant="outline" size="sm" onClick={() => void stopMissionAsked(nodeId)}>
        {t.stop}
      </Button>
    </footer>
  );
}

/**
 * A team member that reported blocked asks the person (the report's own rule: it needs a decision or help from outside):
 * its question as the agent wrote it, and Show, which brings its terminal up, where the answer is typed. Each blocked
 * member's question stands in the foot in the shape of the others (title, the text, the answer at the right end); a few
 * at once are counted, not all spelled out.
 */
function BlockedPrompt({ members }: { members: readonly Member[] }) {
  const t = useMessages(missionMessages).blocked;
  const shown = members.slice(0, MAX_BLOCKED_ASKED);
  return (
    <>
      {shown.map((member) => (
        <div key={member.nodeId} data-mission-blocked={member.name} role="group" aria-label={t.title(member.name)} className="flex shrink-0 flex-col gap-1.5 border-t border-dp-line px-3 py-2">
          <p className={READING}>{t.title(member.name)}</p>
          {/* The agent's own words, drawn (Markdown, or its OpenUI Lang), in a bounded scroller. */}
          <div data-blocked-question className="max-h-24 overflow-y-auto text-dp-text">
            <GeneratedText text={member.report?.summary ?? ""} compact reading />
          </div>
          <div className="flex justify-end gap-2">
            <Hint label={t.showTitle(member.name)}>
              <AccentButton size="sm" onClick={() => focusNode(member.nodeId)}>
                {t.show(member.name)}
              </AccentButton>
            </Hint>
          </div>
        </div>
      ))}
      {members.length > shown.length && <p className="shrink-0 border-t border-dp-line px-3 py-2">{t.more(members.length - shown.length)}</p>}
    </>
  );
}

/**
 * `land`'s question, where the user watches the mission: which commits their branch would get, Land and Not now. This
 * click, or the toast's, is the only way a mission lands (`./land.ts`): never an agent's word.
 */
function LandPrompt({ nodeId, landing }: { nodeId: string; landing: LandRequest }) {
  const t = useMessages(missionMessages).land;
  const keepFocus = useKeepFocus();
  const more = landing.count - landing.commits.length;
  return (
    <div data-mission-land role="group" aria-label={t.title(landing.target)} className="flex shrink-0 flex-col gap-1.5 border-t border-dp-line px-3 py-2">
      <p className={READING}>{t.title(landing.target)}</p>
      <p>{t.body(landing.target, landing.count, landing.branch)}</p>
      {!landing.fastForward && <p>{t.moved(landing.target, landing.branch)}</p>}
      <ul className="max-h-24 overflow-y-auto font-mono text-dp-text-3">
        {landing.commits.map((line) => (
          <li key={line} className="truncate">
            {line}
          </li>
        ))}
        {more > 0 && <li>{t.more(more)}</li>}
      </ul>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" className="text-dp-text-2 hover:text-dp-text" onClick={() => keepFocus(() => answerLand(nodeId, landing.at, false))}>
          {t.notNow}
        </Button>
        <AccentButton size="sm" onClick={() => keepFocus(() => answerLand(nodeId, landing.at, true))}>
          {t.land}
        </AccentButton>
      </div>
    </div>
  );
}

/**
 * A launch the Fleet refused: what failed, and what to do. When something from an earlier mission is in the way (a
 * folder or a branch that already exists), the way on is the panel's: "Clean up leftovers…", which asks the question.
 */
function LaunchFailed({ nodeId, error }: { nodeId: string; error: string }) {
  const t = useMessages(missionMessages);
  const keepFocus = useKeepFocus();
  const inTheWay = /already exists/.test(error);
  const clean = async () => {
    const asked = await askLeftovers(nodeId);
    if (asked.refused) toastError(t.leftovers.failed, { error: asked.text });
  };
  return (
    <InlineProblem
      place="row"
      title={t.launchFailed.title}
      next={inTheWay ? t.launchFailed.inTheWay : t.launchFailed.next}
      error={error}
      action={inTheWay ? { label: t.leftovers.menu, onClick: () => keepFocus(clean) } : undefined}
      className="border-t border-dp-line px-3 py-2"
    />
  );
}

/**
 * A Land refused, where its question stood and until the next one: why, the files in the way, and "Land again" for what
 * the user can clear. A conflict has none: an agent resolves it, and `land` asks again.
 */
function LandRefused({ nodeId, refusal }: { nodeId: string; refusal: LandRefusal }) {
  const t = useMessages(missionMessages).land;
  const keepFocus = useKeepFocus();
  const { target } = refusal.request;
  const dirty = refusal.kind === "dirty";
  const conflict = refusal.kind === "conflict";
  return (
    <InlineProblem
      place="row"
      tone={refusal.kind === "failed" ? "error" : "warning"}
      title={dirty ? t.dirty(target) : conflict ? t.conflict(target) : t.failed}
      next={dirty ? t.dirtyNext(refusal.files ?? "") : conflict ? t.conflictNext(refusal.files ?? "") : undefined}
      error={refusal.error}
      action={conflict ? undefined : { label: t.again, onClick: () => keepFocus(() => landAgain(nodeId)) }}
      className="border-t border-dp-line px-3 py-2"
    />
  );
}

/**
 * "Clean up the mission": the one path the Fleet's clean_up_mission takes too (`cleanFromPanel`), its toast shown once.
 * The leftovers of past missions are the Fleet's ⋯ menu's (`FleetNode`): two clean-ups side by side read alike.
 */
function SummaryActions({ nodeId }: { nodeId: string }) {
  const t = useMessages(missionMessages);
  const keepFocus = useKeepFocus();
  return (
    <footer data-mission-actions className="flex shrink-0 justify-end gap-2 border-t border-dp-line px-3 py-2">
      <Button variant="outline" size="sm" onClick={() => keepFocus(() => cleanFromPanel(nodeId))}>
        {t.clean}
      </Button>
    </footer>
  );
}

/**
 * The question "Clean up leftovers" asks, where the user watches the Fleet: every worktree and branch of past missions,
 * with what becomes of each and why what stays, stays. Its Clean up, or the toast's, is the only way they are cleaned
 * up (`./leftovers.ts`): never an agent's word. Not now does nothing.
 */
function LeftoversPrompt({ nodeId, ask }: { nodeId: string; ask: LeftoversRequest }) {
  const t = useMessages(missionMessages).leftovers;
  const keepFocus = useKeepFocus();
  const [details, setDetails] = useState(false);
  const list = useId();
  const { worktrees, branches, trash, strays, keptFolder, target } = ask.leftovers;
  const plan = planOf(ask.leftovers);
  const worktreeLine = (w: LeftoversRequest["leftovers"]["worktrees"][number]) => {
    if (w.kept) return t.kept(w.kept);
    if (w.gone) return t.gone;
    const steps = [w.wip ? t.wip(w.branch) : "", w.moveCount > 0 ? t.moves(w.moves, w.moveCount, `${keptFolder}\\${w.name}`) : "", t.worktreeGoes];
    return steps.filter(Boolean).join("; ");
  };
  return (
    <div data-mission-leftovers role="group" aria-label={t.title} className="flex shrink-0 flex-col gap-1.5 border-t border-dp-line px-3 py-2">
      <p className={READING}>{t.title}</p>
      <p>{t.body(worktrees.length, branches.length)}</p>
      {/* What the click does and what it leaves, in the future, as counts: the names and paths are behind "Show details". */}
      <p data-leftovers-plan className="text-dp-text">
        {[t.removes({ worktrees: plan.worktrees, wip: plan.wip, branches: plan.branches, folders: plan.folders, target: target ?? "your branch" }), t.keeps({ worktrees: plan.keptWorktrees, worktreeReasons: plan.worktreeReasons, branches: plan.keptBranches, branchReasons: plan.branchReasons })]
          .filter(Boolean)
          .join(" ")}
      </p>
      {/* What the click does besides: the finished terminals still in the worktrees that go are closed first. */}
      {ask.closing && ask.closing.length > 0 && <p>{t.closing(ask.closing.map((c) => c.name))}.</p>}
      <Button type="button" variant="ghost" size="xs" aria-expanded={details} aria-controls={list} onClick={() => setDetails(!details)} className="-ml-2 w-fit self-start font-normal text-dp-text-2 hover:text-dp-text">
        {details ? t.hideDetails : t.showDetails}
        <ChevronDown aria-hidden className={cn("size-4 text-dp-text-3 transition-transform duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-none", details && "rotate-180")} />
      </Button>
      {details && (
        <ul id={list} data-leftovers-details className="max-h-40 overflow-y-auto font-mono text-dp-text-3">
          {/* The guarantee that ignored files are moved, not lost, said once where the lines naming them stand (audit 3 F-41). */}
          {plan.aside && <li className="font-sans text-dp-text-2">{t.aside}</li>}
          {worktrees.map((w) => (
            <li key={`w-${w.name}`} className={cn(w.kept && "text-dp-text-2")}>
              {w.name}: {worktreeLine(w)}
            </li>
          ))}
          {branches.map((b) => (
            <li key={`b-${b.name}`} className={cn(b.kept && "text-dp-text-2")}>
              {b.name}: {b.kept ? t.kept(b.kept) : t.deleted(target ?? "")}
            </li>
          ))}
          {trash.length > 0 && <li>{t.trash(trash.length)}</li>}
          {strays.length > 0 && <li>{t.strays(strays.join(", "))}</li>}
        </ul>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" className="text-dp-text-2 hover:text-dp-text" onClick={() => keepFocus(() => answerLeftovers(nodeId, ask.at, false))}>
          {t.notNow}
        </Button>
        <AccentButton size="sm" onClick={() => keepFocus(() => answerLeftovers(nodeId, ask.at, true))}>
          {t.cleanCount(plan.worktrees, plan.branches, plan.folders)}
        </AccentButton>
      </div>
    </div>
  );
}
