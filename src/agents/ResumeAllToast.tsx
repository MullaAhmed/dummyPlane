import { useEffect } from "react";
import { toast } from "sonner";
import { canvasStore } from "@/canvas/canvasStore";
import { QuestionCard, type Decision } from "@/shell/DecisionToast";
import { liveNodeIds } from "@/canvas/sceneSync";
import { createStore, useStore } from "zustand";
import { isLiveInRust, resumeTerminal } from "@/nodes/terminal/registry";
import { mayRestart, restartByHand } from "@/nodes/terminal/restartByHand";
import { nodesStore, useNodes, type NodeRecord } from "@/store/nodes";
import { isRunning, terminalStatusStore, type TerminalStatus } from "@/store/terminalStatus";
import { useMessages } from "@/i18n";
import { LANE_BOTTOM } from "@/shell/layout";
import { agentsMessages } from "./messages";
import { workspaceResumeOffer, type ResumeOffer } from "./resumable";

/**
 * The offer sits bottom-right, where the agents panel may reach: the panel stops above it. `leftOut`: it has the
 * line naming the finished sub-agents it leaves stopped.
 */
export const resumeOfferStore = createStore<{ open: boolean; leftOut?: boolean }>()(() => ({ open: false }));
/** The offer's height, in px: its question and its two buttons (81 drawn), and a little air. */
export const RESUME_OFFER_HEIGHT = 84;
/** The room the offer takes from the window's bottom edge, in px: the toasts' foot at the lane's (shell/layout.ts), and the toast. */
export const RESUME_OFFER_ROOM = LANE_BOTTOM + RESUME_OFFER_HEIGHT;
/** The height of the line naming the finished sub-agents left stopped (13 px text, its 20 px line and the gap above it). */
export const RESUME_OFFER_LINE = 22;

/** The room the agents panel leaves the offer, null without one. */
export const resumeOfferRoom = (state: { open: boolean; leftOut?: boolean }): number | null =>
  state.open ? RESUME_OFFER_ROOM + (state.leftOut ? RESUME_OFFER_LINE : 0) : null;

/** Workspaces whose offer was answered: it does not come back before the next launch. */
const answered = new Set<string>();
const toastId = (workspaceId: string) => `resume-all-${workspaceId}`;
const RELAUNCH_STAGGER_MS = 300;

function liveSet(ids: string[]): Set<string> {
  return new Set(ids.filter(isLiveInRust));
}

/** Terminals on the canvas on screen; closed ones are kept in memory for undo. */
function sceneSet(): Set<string> {
  return new Set(liveNodeIds(canvasStore.getState().api?.getSceneElements() ?? []));
}

/** The workspace's offer as things stand: what it resumes, and the finished sub-agents it leaves stopped. */
function offerOf(nodes: Record<string, NodeRecord>, statuses: Record<string, TerminalStatus>, workspaceId: string): ResumeOffer {
  return workspaceResumeOffer(nodes, statuses, workspaceId, liveSet(Object.keys(nodes)), sceneSet());
}

function ResumeAllToast({ workspaceId }: { workspaceId: string }) {
  const t = useMessages(agentsMessages).resumeAll;
  const nodes = useNodes((s) => s.nodes);
  const statuses = useStore(terminalStatusStore, (s) => s.statuses);
  const { resume: ids, stayStopped } = offerOf(nodes, statuses, workspaceId);
  const leftOut = stayStopped.length;

  useEffect(() => {
    if (ids.length === 0) {
      toast.dismiss(toastId(workspaceId));
      resumeOfferStore.setState({ open: false });
    }
  }, [ids.length, workspaceId]);
  useEffect(() => {
    if (resumeOfferStore.getState().open) resumeOfferStore.setState({ leftOut: leftOut > 0 });
  }, [leftOut]);

  const answer = () => {
    answered.add(workspaceId);
    toast.dismiss(toastId(workspaceId));
    resumeOfferStore.setState({ open: false });
  };
  const resumeAll = async () => {
    answer();
    // What others wrote in the project's setup is asked about once, before the first starts. Given up, they stay stopped.
    const may = await mayRestart(ids);
    // Each the user's, at its turn: one restarted meanwhile (its menu, its card, its mission's restore) is not started
    // a second time, whether it is still starting or runs already: a start would kill the session just opened.
    ids
      .filter((id) => may.has(id))
      .forEach((id, i) => setTimeout(() => !isRunning(id) && void restartByHand(id, () => resumeTerminal(id), { asked: true }), i * RELAUNCH_STAGGER_MS));
  };

  const offer: Decision = {
    title: t.title(ids.length),
    // Finished sub-agents stay on their saved screen: said, so the user knows why they were not counted.
    description: leftOut > 0 ? t.stayStopped(leftOut) : undefined,
    action: { label: t.yes, onClick: () => void resumeAll() },
    cancel: { label: t.no, onClick: answer },
  };
  return <QuestionCard data-resume-toast {...offer} />;
}

/** Offers to resume the stopped terminals of a workspace; finished sub-agents stay stopped (`isFinishedSubAgent`). */
export function offerResumeAll(workspaceId: string) {
  if (answered.has(workspaceId)) return;
  const offer = offerOf(nodesStore.getState().nodes, terminalStatusStore.getState().statuses, workspaceId);
  if (offer.resume.length === 0) return;
  resumeOfferStore.setState({ open: true, leftOut: offer.stayStopped.length > 0 });
  toast.custom(() => <ResumeAllToast workspaceId={workspaceId} />, {
    id: toastId(workspaceId),
    duration: Infinity,
  });
}

/** Leaving the workspace hides the offer without answering it. */
export function dismissResumeOffer(workspaceId: string) {
  toast.dismiss(toastId(workspaceId));
  resumeOfferStore.setState({ open: false });
}
