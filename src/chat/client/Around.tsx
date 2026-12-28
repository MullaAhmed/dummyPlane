import { useEffect, useRef } from "react";
import { useStore } from "zustand";
import { nextWaiting, useWaitingAgents } from "@/agents/waitingAgents";
import { useMessages } from "@/i18n";
import { cutWhole } from "@/lib/cut";
import { useActivities } from "@/store/agentActivity";
import { useNodes } from "@/store/nodes";
import { useWorkspaces } from "@/store/workspaces";
import { shellMessages } from "@/shell/messages";
import { answerAgent, showOnCanvas } from "../chatViewStore";
import { chatMessages } from "../messages";
import { boardsAround, notesAround, stepsAround, useAround } from "../side/around";
import { useEditName } from "../side/editName";
import { chatSideMessages } from "../side/messages";
import type { Side } from "../side/sideStore";
import { blockedAgents } from "./needs";
import { clientTiedStore, onAroundPress, tellClient } from "./bridge";

/** What an agent asks, on its button's hint: it wrote the text, of any length. */
const MOST_ASKED = 160;

/**
 * What the canvas shows around the agent of the thread on the page's screen, said to the page: the page's own header draws it
 * before its panel toggles, as its own toggles (the PanelLayoutControls.tsx patch, `t3/bridge.ts`), so the app draws no
 * bar of its own over the page. Where its work stands, its notes, boards and Edit panel (a press opens the app's panel beside the
 * page, `../side/ChatSide.tsx`), the way to its card, and another agent that waits for the person. Draws nothing itself.
 */
export function AroundInPage({ nodeId, threadId, side }: { nodeId: string | null; threadId: string | null; side: Side }) {
  const t = useMessages(chatSideMessages);
  const view = useMessages(chatMessages).view;
  const notice = useMessages(shellMessages).waitingNotice;
  const steps = useAround(stepsAround, nodeId);
  const notes = useAround(notesAround, nodeId);
  const boards = useAround(boardsAround, nodeId);
  const edit = useEditName(nodeId);
  const asking = useWaitingAgents();
  const workspaces = useWorkspaces((s) => s.workspaces);
  const activities = useActivities();
  const nodes = useNodes((s) => s.nodes);
  // One that reported blocked needs the person too, as the canvas counts it.
  const waiting = [...asking, ...blockedAgents(workspaces.map((w) => w.id), nodes, activities)];
  const tied = useStore(clientTiedStore, (s) => s.tied);
  const others = waiting.filter((agent) => agent.id !== nodeId).length;
  const next = others > 0 ? nextWaiting(waiting, nodeId) : undefined;

  // The step under way, else the failed one, else the next to come: as the app's own bar said it.
  const now = steps.findIndex((step) => step.state === "en_cours");
  const failed = steps.filter((step) => step.state === "echec");
  const done = steps.filter((step) => step.state === "fait").length;
  const shown = now >= 0 ? steps[now] : (failed[0] ?? steps.find((step) => step.state === "a_venir"));
  const around =
    nodeId === null || threadId === null
      ? null
      : {
          threadId,
          ...(steps.length > 0 ? { step: { at: now >= 0 ? t.steps.at(now + 1, steps.length) : t.steps.done(done, steps.length), title: shown?.title ?? "", ...(failed.length > 0 ? { failed: t.steps.failed(failed.length) } : {}) } } : {}),
          notes: { label: t.tabs.notes, count: notes.length },
          board: { label: t.tabs.board, count: boards.length > 1 ? boards.length : 0 },
          edit: { label: t.tabs.edit },
          open: side.tab,
          ...(next ? { waiting: { label: next.decision ? notice.decision[next.decision](next.name) : notice.question(next.name), hint: next.message ? cutWhole(next.message, MOST_ASKED) : t.goAnswer } } : {}),
          canvas: view.showOnCanvas,
          hints: { open: { ...t.open, edit }, close: t.close },
        };
  const said = JSON.stringify(around);
  useEffect(() => {
    if (tied) tellClient({ dp: "around", around: JSON.parse(said) as unknown });
  }, [said, tied]);

  // A press in the page's header, answered with what stands now.
  const at = useRef({ side, nodeId, next });
  at.current = { side, nodeId, next };
  useEffect(
    () =>
      onAroundPress((what) => {
        const { side, nodeId, next } = at.current;
        if (what === "canvas") return nodeId !== null && showOnCanvas(nodeId);
        if (what === "waiting") return next && answerAgent(next);
        side.toggle(what);
      }),
    [],
  );
  return null;
}
