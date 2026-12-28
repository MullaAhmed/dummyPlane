import type { ReactNode } from "react";
import { useStore } from "zustand";
import { KanbanSquare, Pencil, SquareDashedMousePointer, StickyNote, type LucideIcon } from "lucide-react";
import { nextWaiting, useWaitingAgents } from "@/agents/waitingAgents";
import { stateWords } from "@/agents/messages";
import { useMessages } from "@/i18n";
import { cutWhole } from "@/lib/cut";
import { cn } from "@/lib/utils";
import type { Step } from "@/nodes/steps";
import { RamChip } from "@/nodes/terminal/RamChip";
import { StatusDot } from "@/nodes/terminal/StatusDot";
import { Hint, IconButton } from "@/shell/buttons";
import { shellMessages } from "@/shell/messages";
import { agentActivityStore } from "@/store/agentActivity";
import { nodeNameOf, terminalOf, useNodes } from "@/store/nodes";
import { StepMark } from "../ChatFeed";
import { answerAgent, showOnCanvas } from "../chatViewStore";
import { chatMessages } from "../messages";
import { boardsAround, notesAround, stepsAround, useAround } from "./around";
import { useEditName } from "./editName";
import { chatSideMessages } from "./messages";
import type { Side, SideTab } from "./sideStore";

const BUTTON =
  "flex h-7 min-w-0 items-center gap-1.5 rounded-md px-2 text-xs text-dp-text-2 outline-none transition-colors duration-(--dp-dur-fast) ease-(--dp-ease-out) hover:bg-dp-hover hover:text-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent/70";

/**
 * A line over the conversation, never on it: where the agent's work stands, and the way to what the canvas shows around
 * it (`./ChatSide.tsx`). The same over the chat page and over the app's own chat. Opaque, as the chat page under it is. `agent`:
 * over the chat page it says first who the agent is, as the app's own chat does in its head.
 */
export function SideBar({ nodeId, side, agent = false }: { nodeId: string | null; side: Side; agent?: boolean }) {
  const t = useMessages(chatSideMessages);
  const steps = useAround(stepsAround, nodeId);
  const notes = useAround(notesAround, nodeId);
  const boards = useAround(boardsAround, nodeId);
  const edit = useEditName(nodeId);
  // A page of no agent's has nothing around it: the bar stands there only while someone waits.
  const someoneWaits = useWaitingAgents().length > 0;
  if (nodeId === null && !someoneWaits) return <div aria-live="polite" />;
  const opener = (tab: SideTab, Icon: LucideIcon, count: number, hint: string): ReactNode => (
    <Hint label={side.tab === tab ? t.close : hint} side="bottom">
      <button type="button" data-side-button={tab} aria-expanded={side.tab === tab} onClick={() => side.toggle(tab)} className={cn(BUTTON, "shrink-0", side.tab === tab && "bg-dp-accent-soft text-dp-text")}>
        <Icon aria-hidden className="size-3.5" />
        {t.tabs[tab]}
        {count > 0 && <span className="font-mono tabular-nums">{count}</span>}
      </button>
    </Hint>
  );
  return (
    <div data-chat-side-bar="" className="flex h-9 shrink-0 items-center gap-1 border-b border-dp-line bg-(--dp-sticky-ground,var(--dp-surface)) px-2">
      {agent && nodeId !== null && <Agent nodeId={nodeId} />}
      {steps.length > 0 && <StepLine steps={steps} open={side.tab === "steps"} onPress={() => side.toggle("steps")} />}
      <WaitingFor nodeId={nodeId} />
      {nodeId !== null && (
        <span className="flex shrink-0 items-center gap-1">
          {opener("notes", StickyNote, notes.length, t.open.notes)}
          {opener("board", KanbanSquare, boards.length > 1 ? boards.length : 0, t.open.board)}
          {opener("edit", Pencil, 0, edit)}
        </span>
      )}
    </div>
  );
}

/** What an agent asks, on its button's hint: it wrote the text, of any length. */
const MOST_ASKED = 160;

/**
 * Another agent that waits for the person, whose card is under the view: a press goes to it, then the next one shows,
 * round all of them. The canvas's own notice (`@/shell/WaitingNotice`) is away meanwhile. The live region stays
 * mounted: one that appears with its text is not announced.
 */
function WaitingFor({ nodeId }: { nodeId: string | null }) {
  const t = useMessages(shellMessages).waitingNotice;
  const { goAnswer } = useMessages(chatSideMessages);
  const waiting = useWaitingAgents();
  const others = waiting.filter((agent) => agent.id !== nodeId).length;
  const next = others > 0 ? nextWaiting(waiting, nodeId) : undefined;
  return (
    <span aria-live="polite" className="ml-auto flex min-w-28 shrink items-center justify-end">
      {next && (
        <Hint label={next.message ? cutWhole(next.message, MOST_ASKED) : goAnswer} side="bottom">
          <button type="button" data-side-waiting={next.id} onClick={() => answerAgent(next)} className={cn(BUTTON, "bg-dp-wait/15 text-dp-text")}>
            <StatusDot state="waiting" />
            <span className="min-w-0 truncate font-medium">{next.decision ? t.decision[next.decision](next.name) : t.question(next.name)}</span>
            {others > 1 && <span className="shrink-0 tabular-nums">{t.others(others - 1)}</span>}
          </button>
        </Hint>
      )}
    </span>
  );
}

/** Who the agent is, where it stands, what it last reported, and the way to its card. */
function Agent({ nodeId }: { nodeId: string }) {
  const words = useMessages(stateWords);
  const t = useMessages(chatMessages);
  const name = useNodes((s) => nodeNameOf(s.nodes[nodeId]) ?? "");
  const report = useNodes((s) => terminalOf(s.nodes[nodeId])?.lastReport);
  const activity = useStore(agentActivityStore, (s) => s.activities[nodeId]?.activity ?? "idle");
  const state = activity === "working" || activity === "waiting" ? activity : "idle";
  return (
    <span data-side-agent="" className="flex min-w-0 shrink items-center gap-1.5 border-r border-dp-line pr-1 pl-2 text-xs text-dp-text-2">
      <span className="max-w-48 min-w-0 truncate font-medium text-dp-text">{name}</span>
      <StatusDot state={state} />
      <span className="shrink-0">{state === "idle" ? words.ready : words[state]}</span>
      {report && state === "idle" && (
        <span title={report.summary} className="shrink-0">
          · {t.sender.report(t.sender.status[report.status])}
        </span>
      )}
      <RamChip nodeId={nodeId} />
      <IconButton label={t.view.showOnCanvas} onClick={() => showOnCanvas(nodeId)}>
        <SquareDashedMousePointer />
      </IconButton>
    </span>
  );
}

/** "Step 3 of 5 · Patch the guard": the step under way, else how many are done; a failed one is said whatever else is. */
function StepLine({ steps, open, onPress }: { steps: readonly Step[]; open: boolean; onPress: () => void }) {
  const t = useMessages(chatSideMessages);
  const now = steps.findIndex((step) => step.state === "en_cours");
  const failed = steps.filter((step) => step.state === "echec");
  const done = steps.filter((step) => step.state === "fait").length;
  // Nothing under way: the failed step is the news, else the next one to come.
  const shown = now >= 0 ? steps[now] : (failed[0] ?? steps.find((step) => step.state === "a_venir"));
  return (
    <Hint label={open ? t.close : t.open.steps} side="bottom">
      <button type="button" data-side-button="steps" aria-expanded={open} onClick={onPress} className={cn(BUTTON, open && "bg-dp-accent-soft text-dp-text")}>
        <StepMark state={shown?.state ?? "fait"} />
        <span className="shrink-0 tabular-nums">{now >= 0 ? t.steps.at(now + 1, steps.length) : t.steps.done(done, steps.length)}</span>
        {shown && <span className="min-w-0 truncate font-medium text-dp-text">{shown.title}</span>}
        {failed.length > 0 && <span className="shrink-0 rounded-sm bg-dp-danger/15 px-1.5 py-0.5 text-dp-text">{t.steps.failed(failed.length)}</span>}
      </button>
    </Hint>
  );
}
