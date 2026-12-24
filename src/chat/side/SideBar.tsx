import type { ReactNode } from "react";
import { useStore } from "zustand";
import { KanbanSquare, SquareDashedMousePointer, StickyNote, type LucideIcon } from "lucide-react";
import { stateWords } from "@/agents/messages";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import type { Step } from "@/nodes/steps";
import { RamChip } from "@/nodes/terminal/RamChip";
import { StatusDot } from "@/nodes/terminal/StatusDot";
import { Hint, IconButton } from "@/shell/buttons";
import { agentActivityStore } from "@/store/agentActivity";
import { nodeNameOf, terminalOf, useNodes } from "@/store/nodes";
import { StepMark } from "../ChatFeed";
import { showOnCanvas } from "../chatViewStore";
import { chatMessages } from "../messages";
import { boardsAround, notesAround, stepsAround, useAround } from "./around";
import { chatSideMessages } from "./messages";
import type { Side, SideTab } from "./sideStore";

const BUTTON =
  "flex h-7 min-w-0 items-center gap-1.5 rounded-md px-2 text-xs text-dp-text-2 outline-none transition-colors duration-(--dp-dur-fast) ease-(--dp-ease-out) hover:bg-dp-hover hover:text-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent/70";

/**
 * A line over the conversation, never on it: where the agent's work stands, and the way to what the canvas shows around
 * it (`./ChatSide.tsx`). The same over T3's client and over the app's own chat. Opaque, as T3's page under it is. `agent`:
 * over T3's client it says first who the agent is, as the app's own chat does in its head.
 */
export function SideBar({ nodeId, side, agent = false }: { nodeId: string | null; side: Side; agent?: boolean }) {
  const t = useMessages(chatSideMessages);
  const steps = useAround(stepsAround, nodeId);
  const notes = useAround(notesAround, nodeId);
  const boards = useAround(boardsAround, nodeId);
  if (nodeId === null) return null;
  const opener = (tab: SideTab, Icon: LucideIcon, count: number): ReactNode => (
    <Hint label={side.tab === tab ? t.close : t.open[tab]} side="bottom">
      <button type="button" data-side-button={tab} aria-expanded={side.tab === tab} onClick={() => side.toggle(tab)} className={cn(BUTTON, "shrink-0", side.tab === tab && "bg-dp-accent-soft text-dp-text")}>
        <Icon aria-hidden className="size-3.5" />
        {t.tabs[tab]}
        {count > 0 && <span className="font-mono tabular-nums">{count}</span>}
      </button>
    </Hint>
  );
  return (
    <div data-chat-side-bar="" className="flex h-9 shrink-0 items-center gap-1 border-b border-dp-line bg-(--dp-sticky-ground,var(--dp-surface)) px-2">
      {agent && <Agent nodeId={nodeId} />}
      {steps.length > 0 && <StepLine steps={steps} open={side.tab === "steps"} onPress={() => side.toggle("steps")} />}
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {opener("notes", StickyNote, notes.length)}
        {opener("board", KanbanSquare, boards.length > 1 ? boards.length : 0)}
      </span>
    </div>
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
