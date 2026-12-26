import { createElement, useLayoutEffect, useState } from "react";
import { toast, type ExternalToast } from "sonner";
import { fleetOfMissionNode } from "@/agents/missionLayout";
import { canvasStore } from "@/canvas/canvasStore";
import type { Rect } from "@/canvas/groups";
import { showDecisionToast, type Decision } from "@/shell/DecisionToast";
import { BOTTOM_BAR_HEIGHT, TOP_ROW_HEIGHT } from "@/shell/layout";
import { TOAST_ASKS } from "@/components/ui/sonner";
import { NewsMark } from "@/notifications/NewsMark";
import { notificationsStore } from "@/notifications/store";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, terminalOf } from "@/store/nodes";
import { screenTabId, screenView } from "@/store/screen";
import { projectsStore } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { isCoveredByCard } from "@/nodes/far/covered";
import { FAR_IN, FAR_OUT } from "@/nodes/far/farAt";
import { bodyRoom, footLift } from "./footLift";
import { memberOf } from "./store";

/**
 * The toasts a mission leaves on screen until they are dealt with (`duration: Infinity`): a question to the user
 * (Land, Clean up leftovers) and the outcome of a clean-up that kept something. Nothing ends them by itself, so each
 * one is tied to the thing it speaks of, and goes when that does:
 *
 * - A question follows the state that holds it (`trackQuestionToast`): the mission's `landing`, the leftovers' ask. The
 *   user's click answers it, but so can anything else: the mission cleaned up, its Fleet deleted or closed, a new
 *   read that finds nothing left. The toast goes at the first change of the stores, whoever made it.
 * - A question has one home, the Fleet's panel (`askInToast`): the toast asks it too only while the Fleet is out of
 *   sight, and goes once the Fleet comes into view, where the panel asks it.
 * - The waiting notice follows the same rule (`useFleetsInSight`), and so does the notice of an agent that joined a
 *   mission (`joinInSight`): neither stands over a panel that already says it.
 * - What waits for the person with no answer of its own to press (an agent held long on a dialog, the usage limit) stays
 *   too (`showWaitToast`), and goes as the wait ends.
 * - An outcome keeps one toast per subject (`showOutcomeToast`): a repeat replaces it in place, so a clean-up that
 *   runs again never stacks another one on the screen.
 */

/** The question toasts on screen, by toast id: whether the question each shows still stands. */
const questions = new Map<string, () => boolean>();
let watching = false;

/** Takes off the screen every question toast whose question no longer stands. Safe to call at any time. */
export function sweepQuestionToasts(): void {
  for (const [id, stands] of questions) {
    // It runs inside a store's update, like `installCloseWatch`: a failing check leaves that toast and never throws.
    try {
      if (stands()) continue;
      questions.delete(id);
      toast.dismiss(id);
    } catch (error) {
      console.warn("question toast not checked", error);
    }
  }
}

/**
 * The toast `id` asks a question while `stands()` holds, true for as long as the stores still hold it. Call it
 * before the state that makes it stand changes, so a toast being replaced by a newer question (same id) is never
 * taken for a moot one. A newer registration of the same id replaces the older.
 */
export function trackQuestionToast(id: string, stands: () => boolean): void {
  questions.set(id, stands);
  if (watching) return;
  watching = true;
  watchSight(sweepQuestionToasts);
  // An agent that no longer waits, and news read in the bell's panel, end the toasts that speak of them.
  agentActivityStore.subscribe(sweepQuestionToasts);
  notificationsStore.subscribe(sweepQuestionToasts);
}

/**
 * Something waits for the person and has no answer to press in a toast: an agent held long, the usage limit, a proposal to
 * read. It wears the question mark and the waiting edge (docs/design-system.md, Alerts), stays while `stands()` holds, and
 * closes by hand: it used to leave after four seconds, with the agent still held.
 */
export function showWaitToast(id: string, title: string, stands: () => boolean, { description, action }: Pick<ExternalToast, "description" | "action"> = {}): void {
  trackQuestionToast(id, stands);
  toast(title, {
    id,
    description,
    action,
    icon: createElement(NewsMark, { type: "question", kind: "info" }),
    classNames: { toast: TOAST_ASKS },
    duration: Infinity,
    closeButton: true,
  });
}

/** The toast stays until its news is read in the bell's panel, where coming to the agent reads it too (`@/notifications/seen`). */
export const newsUnread = (nodeId: string) => (): boolean => notificationsStore.getState().entries.some((entry) => !entry.read && entry.plane.nodeId === nodeId);

/**
 * Calls `changed` whenever what says a Fleet is in sight may have changed: the nodes carry the missions and the
 * Fleets, a node closed from the canvas only drops its terminal status, and the view, the workspace and the project on
 * screen say whether a Fleet came into sight. Returns the stop.
 */
function watchSight(changed: () => void): () => void {
  const stops = [
    nodesStore.subscribe(changed),
    terminalStatusStore.subscribe(changed),
    canvasStore.subscribe(changed),
    workspacesStore.subscribe(changed),
    projectsStore.subscribe(changed),
  ];
  return () => stops.forEach((stop) => stop());
}

/**
 * The room a question takes at the foot of a Fleet, in scene px: the prompt (its title, its lines, its commits or
 * worktrees, its answers) and the mission's actions under it (`MissionPanel`, which pins them to the node's bottom).
 */
const QUESTION_ROOM = 220;

/**
 * Where the foot of the Fleet's panel is drawn, in the view's pixels: lifted over the panel's body when the node runs
 * below the window (`footLift`), so the node's own bottom does not say where the question stands. An empty foot (between
 * missions, before the question is drawn in it) has no box: it stands where `footLift` will lift it, by the body's
 * height. Undefined while no panel is mounted (another workspace, a Fleet never shown).
 */
function drawnFootBottom(fleetId: string, node: Rect, view: { scrollY: number; zoom: number; height: number; offsetTop: number }): number | undefined {
  const panel = document.querySelector<HTMLElement>(`[data-mission="${CSS.escape(fleetId)}"]`);
  if (!panel?.isConnected) return undefined;
  const rect = panel.querySelector<HTMLElement>("[data-mission-foot]")?.getBoundingClientRect();
  if (rect && rect.height > 0) return rect.bottom - view.offsetTop;
  const body = panel.querySelector<HTMLElement>("[data-mission-body]");
  const room = body ? bodyRoom(body) : 0;
  return (node.y + node.height + view.scrollY - footLift(node, view, room)) * view.zoom;
}

/**
 * The foot of the Fleet shows whole in the usable band of the view, between the bars, at the zoom the view has: where
 * its panel asks, its answers at the bottom right. Some of the Fleet showing is not enough: its top half in view hides
 * the question. The foot as it is drawn counts: at 960x600 it rises over the body above the command bar, and asks there,
 * so a toast would ask the same question a second time.
 */
function footInSight(fleetId: string): boolean {
  const api = canvasStore.getState().api;
  const element = api?.getSceneElements().find((e) => e.id === fleetId && !e.isDeleted);
  if (!api || !element) return false;
  const { scrollX, scrollY, zoom, width, height, offsetTop } = api.getAppState();
  // From afar the Fleet is its card (nodes/far): the panel, and the answers it asks for, are under it.
  // Read from the zoom, as the card is drawn a moment after it; between the two edges, from whether it is drawn.
  if (zoom.value < FAR_IN || (zoom.value <= FAR_OUT && isCoveredByCard(fleetId))) return false;
  const left = (element.x + scrollX) * zoom.value;
  const right = (element.x + element.width + scrollX) * zoom.value;
  const drawn = drawnFootBottom(fleetId, element, { scrollY, zoom: zoom.value, height, offsetTop: offsetTop ?? 0 });
  const bottom = drawn ?? (element.y + element.height + scrollY) * zoom.value;
  const top = bottom - Math.min(element.height, QUESTION_ROOM) * zoom.value;
  return left >= 0 && right <= width && top >= TOP_ROW_HEIGHT && bottom <= height - BOTTOM_BAR_HEIGHT;
}

/**
 * The user sees the Fleet's question where its panel asks it: its project's canvas is on screen, on the Fleet's
 * workspace, and the view shows the Fleet's foot (the finish alert's "looking at", `shell/finishAlert.ts`, made strict:
 * a Fleet partly in view may hide the question).
 */
export function fleetInSight(fleetId: string): boolean {
  const record = nodesStore.getState().nodes[fleetId];
  if (!record || screenView() !== "project" || record.workspaceId !== screenTabId()) return false;
  return footInSight(fleetId);
}

/**
 * Those of `fleetIds` whose panel asks in sight now (`fleetInSight`). Read before the paint, so what stands down never
 * flashes, and again two frames after a change: the foot's lift is drawn after the store that moved the view.
 */
export function useFleetsInSight(fleetIds: readonly string[]): readonly string[] {
  const wanted = fleetIds.join(" ");
  const [seen, setSeen] = useState("");
  useLayoutEffect(() => {
    if (!wanted) {
      setSeen("");
      return;
    }
    let frame = 0;
    const read = () => setSeen(wanted.split(" ").filter(fleetInSight).join(" "));
    const changed = () => {
      read();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => (frame = requestAnimationFrame(read)));
    };
    changed();
    const stop = watchSight(changed);
    window.addEventListener("resize", changed);
    return () => {
      cancelAnimationFrame(frame);
      stop();
      window.removeEventListener("resize", changed);
    };
  }, [wanted]);
  return seen ? seen.split(" ") : [];
}

/**
 * An agent that joined a mission whose panel is in sight, where its team is listed. Its Fleet is read from the Manager
 * it is, or the Manager that opened it, before the mission's members are written: a team is announced while it forms.
 */
export function joinInSight(nodeId: string): boolean {
  const opener = terminalOf(nodesStore.getState().nodes[nodeId])?.spawnedBy;
  const fleetId = fleetOfMissionNode(nodeId) ?? fleetOfMissionNode(opener ?? "") ?? memberOf(nodeId, { evenUnsent: true })?.fleetId;
  return fleetId !== undefined && fleetInSight(fleetId);
}

/**
 * One home per question: the Fleet's panel asks it, always. The toast `id` asks it as well only while the Fleet is out
 * of sight, and leads with the answer that acts (`showDecisionToast`); it goes when the question no longer `stands()`,
 * or when the Fleet comes into view, where the panel asks the same. A Fleet in sight gets no toast, and one an earlier
 * question left goes. Call it before the state that makes the question stand changes, as `trackQuestionToast`.
 */
export function askInToast(id: string, fleetId: string, stands: () => boolean, decision: Decision): void {
  if (fleetInSight(fleetId)) {
    questions.delete(id);
    toast.dismiss(id);
    return;
  }
  trackQuestionToast(id, () => stands() && !fleetInSight(fleetId));
  showDecisionToast(id, decision);
}

/**
 * The outcome of a clean-up as a toast of its own, `id` naming what it is about: a repeat replaces it. `stays` keeps it
 * on screen with its close button until dismissed (something was kept, and the user is told which and why). Sonner merges
 * a toast's options into the one it replaces, so the options of an outcome that stays are overridden, not just left out.
 */
export function showOutcomeToast(id: string, title: string, description: string, stays: boolean): void {
  // What was kept and why is said nowhere else: one that stays shows every word of it.
  toast.success(title, { id, description, duration: stays ? Infinity : undefined, closeButton: stays ? true : undefined, classNames: stays ? { description: "line-clamp-none!" } : undefined });
}
