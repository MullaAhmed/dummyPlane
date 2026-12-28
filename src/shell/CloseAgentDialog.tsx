import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { messages, useMessages } from "@/i18n";
import { agentStateOf, isAgentNode } from "@/agents/agentState";
import { agentsMessages } from "@/agents/messages";
import { takeOff } from "@/agents/closeAnywhere";
import { sceneAccess } from "@/agents/sceneAccess";
import { removeNodes } from "@/agents/terminals";
import { releaseToCanvas } from "@/canvas/canvasFocus";
import { useActivity } from "@/store/agentActivity";
import { nodeNameOf, nodesStore, sessionOf, useNodes } from "@/store/nodes";
import { isAlive, useTerminalStatus } from "@/store/terminalStatus";
import { uiStore, useUi, type ClosingAgents, type LeavingThing } from "@/store/ui";
import { useExitSnapshot } from "@/lib/useExitSnapshot";
import { QuietButton } from "./buttons";
import { shellMessages } from "./messages";

/**
 * Takes them off their own canvases, each in one step, on screen or not (an agent of another project, closed from the Agents
 * panel; several chats, from the chats' page), with the Undo "Close N finished" offers: it brings them back, stopped.
 */
function closeWithUndo(leaving: readonly string[], agents: readonly string[]) {
  const { nodes } = nodesStore.getState();
  const first = nodes[agents[0]]?.workspaceId;
  // What has no row (a wire) goes with the first agent.
  const canvasOf = (id: string) => nodes[id]?.workspaceId ?? first;
  const removals = [...new Set([first, ...leaving.map(canvasOf)])].flatMap((canvas) => (canvas && takeOff(canvas, leaving.filter((id) => canvasOf(id) === canvas))) || []);
  // Off screen, nothing is left to take off: the canvas on screen is another's.
  if (removals.length === 0) return first && sceneAccess(first)?.shown === false ? undefined : removeNodes(leaving, []);
  const t = messages(agentsMessages).panel;
  toast.success(t.finishedClosed(agents.length), { action: { label: t.undoClose, onClick: () => removals.forEach((removal) => removal.restore()) } });
}

/**
 * "Close Batman?" before closing a running agent, or
 * "Close 2 agents?" when an undo or Delete took several at once.
 * A fleet in mission says what its closing leaves behind. An agent that opened sub-agents (spawn_agent) offers
 * to close them too, ticked by default.
 */
export function CloseAgentDialog() {
  const closing = useUi((s) => s.closing);
  // The last request stays mounted while the dialog animates out: a key turning "" would cut its exit.
  const last = useRef<ClosingAgents | null>(null);
  const shown = useRef(false);
  const requests = useRef(0);
  // A new request: the dialog opens, or another closing replaces the one it shows.
  if (closing && (!shown.current || closing !== last.current)) requests.current += 1;
  shown.current = closing !== null;
  if (closing) last.current = closing;
  // Keyed by the request: each one starts with "Also close" ticked, the same agents asked twice included.
  return <CloseAgentContent key={requests.current} closing={closing ?? last.current} open={closing !== null} />;
}

function CloseAgentContent({ closing, open }: { closing: ClosingAgents | null; open: boolean }) {
  const all = useMessages(shellMessages);
  const t = all.closeAgent;
  const alsoId = useId();
  /** Confirmed: what had the keyboard leaves with the agent, so the canvas takes it. */
  const confirmed = useRef(false);
  const [withChildren, setWithChildren] = useState(true);
  const nodes = useNodes((s) => s.nodes);
  const activity = useActivity(closing?.agents[0] ?? "");
  const status = useTerminalStatus(closing?.agents[0] ?? "");
  const names = (closing?.agents ?? []).map((id) => nodeNameOf(nodes[id]) || all.fallbackAgent);
  const close = () => uiStore.getState().setClosing(null);
  // Deleted with stopped ones (a selection): the question is about those that run, the others are named after it.
  const alsoStopped = closing?.stopped ?? [];
  const running = names.slice(0, names.length - alsoStopped.length);
  const one = running.length <= 1;
  const alone = names.length <= 1;
  const name = names[0] ?? t.fallbackName;
  const first = closing?.agents[0] ? nodes[closing.agents[0]] : undefined;
  const fleet = one && first?.kind === "fleet";
  const inMission = fleet && first.payload.mission?.state === "en_cours";
  // "is working" or "is ready", by what the agent is doing, read as its pill reads it
  // (agentState): an agent that exited, a process that stopped or a plain console (no agent) is neither.
  const agentState = isAgentNode(first) ? agentStateOf(status, activity) : null;
  const state = agentState === "working" ? "Working" : agentState === "ready" ? "Ready" : null;
  const chat = one && sessionOf(first)?.engine !== undefined;
  const children = closing?.children ?? [];
  // Asked for its sub-agents only: the agent itself has stopped (one being started again has not).
  const stopped = one && children.length > 0 && closing !== null && !isAlive(closing.agents[0]);
  const finished = closing?.finished;
  const question = finished
    ? t.finished(names, finished.kept.map((id) => nodeNameOf(nodes[id]) || all.fallbackAgent))
    : !one
    ? t.several(running)
    : inMission
      ? t.inMission(name)
      : stopped
        ? t.stopped(name)
        : fleet
          ? state ? t[`fleet${state}`](name) : t.fleet(name)
          : chat ? t[state === "Working" ? "chatWorking" : "chatReady"](name) : state ? t[`agent${state}`](name) : t.agent(name);
  const others = (Object.entries(closing?.others ?? {}) as [LeavingThing, number][]).map(([thing, count]) => t.things[thing](count));
  const also = [
    ...(alsoStopped.length > 0 ? [t.stoppedToo(names.slice(running.length))] : []),
    ...(others.length > 0 ? [t.others(others)] : []),
  ];
  const description = also.length > 0 ? [question, ...also].map((said) => (said.endsWith(".") ? said : `${said}.`)).join(" ") : question;
  // The agents are gone once closed: the exit keeps the words the dialog asked with.
  const shown = useExitSnapshot(open, {
    title: alone ? t.titleOne(name) : t.titleMany(names.length),
    description,
    childNames: children.map((id) => nodeNameOf(nodes[id]) || all.fallbackAgent),
    confirmLabel: fleet && alone ? t.confirmFleet : alone ? t.confirmOne : t.confirmMany,
  });
  const confirm = () => {
    if (!closing || !open) return;
    if (closing.finished) return closing.finished.close();
    const leaving = withChildren ? [...closing.remove, ...children] : closing.remove;
    confirmed.current = true;
    // The canvas reflows the trees of the spawned agents that leave. A parent let go of a group that leaves (an undo's
    // question) is taken out of it in the same step, which only the plain removal does.
    if (closing.release?.length) return removeNodes(leaving, closing.release);
    closeWithUndo(leaving, [...closing.agents, ...(withChildren ? children : [])]);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          if (!confirmed.current) return;
          event.preventDefault();
          releaseToCanvas();
        }}
      >
        <DialogHeader>
          <DialogTitle>{shown.title}</DialogTitle>
          <DialogDescription>{shown.description}</DialogDescription>
        </DialogHeader>
        {children.length > 0 && (
          <div className="flex items-start gap-2">
            <Checkbox
              id={alsoId}
              className="mt-0.5"
              checked={withChildren}
              onCheckedChange={(checked) => setWithChildren(checked === true)}
            />
            <Label htmlFor={alsoId} className="block text-sm font-normal leading-5 text-dp-text-2">
              {t.alsoChildren(shown.childNames)}
            </Label>
          </div>
        )}
        <DialogFooter>
          <QuietButton onClick={close}>{t.cancel}</QuietButton>
          <Button
            variant="destructive"
            size="lg"
            onClick={() => {
              confirm();
              close();
            }}
          >
            {shown.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
