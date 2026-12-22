import { toast } from "sonner";
import { createStore, useStore } from "zustand";
import { isClosedNode } from "@/agents/closedNode";
import { removeFromStoredScene, removeNodes } from "@/agents/terminals";
import { canvasStore } from "@/canvas/canvasStore";
import { messages } from "@/i18n";
import { missionCleanLeftovers, missionLeftovers, type Cleanup, type HeldOpen, type Leftovers } from "@/ipc/mission";
import { toastError } from "@/lib/errorToast";
import { outlasts } from "@/lib/outlasts";
import { agentMessages } from "@/mcp/messages";
import { nodeNameOf, nodesStore, terminalOf } from "@/store/nodes";
import { isRunning } from "@/store/terminalStatus";
import { endAgents, isChat } from "./chats";
import { workspacesStore } from "@/store/workspaces";
import { reasonsOf, removedCounts } from "./cleanedCounts";
import { CLEANUP_WAIT_MS } from "./cleanup";
import { notify } from "./events";
import { missionFolder } from "./folder";
import { finishedTerminal } from "./keptOpen";
import { missionMessages } from "./messages";
import { askInToast, showOutcomeToast, sweepQuestionToasts } from "./missionToasts";
import { oneLine } from "./mission";
import { missionOf } from "./store";

/**
 * "Clean up leftovers": the `dummyplane/*` worktrees and branches past missions left in a project (one kept at its
 * clean-up, one whose mission was freed since) stay reachable. The panel's button, or the Fleet's clean_up_leftovers,
 * reads them and asks the user, with what becomes of each; only the user's Clean up acts (`answerLeftovers`), by the
 * mission clean-up's own rules, never losing work. "Not now" does nothing. What a live mission holds is never read.
 * A terminal of a finished agent (reported or stopped) does not keep its worktree: the question lists it and the click
 * closes it first; one at work, or waiting for the user, keeps its worktree and is never closed.
 */

const t = () => messages(agentMessages).leftovers;
const u = () => messages(missionMessages).leftovers;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const toastId = (fleetId: string) => `leftovers-${fleetId}`;
const plain = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

/** A finished terminal (`finishedTerminal`) sitting in a worktree the question removes: the Clean up closes it first. */
export interface Closing {
  id: string;
  name: string;
  cwd: string;
}

/** The question shown to the user: what was read, when, and who asked (the Fleet, to tell the outcome). */
export interface LeftoversRequest {
  at: number;
  project: string;
  leftovers: Leftovers;
  /** The finished terminals still in the worktrees that go, which the click closes first; none when absent. */
  closing?: Closing[];
  askedBy?: string;
}

/** The questions open, by Fleet: in memory only, read again at the click. */
export const leftoversStore = createStore<{ asks: Record<string, LeftoversRequest> }>(() => ({ asks: {} }));

export const useLeftoversAsk = (fleetId: string) => useStore(leftoversStore, (s) => s.asks[fleetId]);

function setAsk(fleetId: string, ask: LeftoversRequest | undefined) {
  leftoversStore.setState((s) => {
    const asks = { ...s.asks };
    if (ask) asks[fleetId] = ask;
    else delete asks[fleetId];
    return { asks };
  });
  // A question taken away takes its toast with it, whoever took it. A newer one replaces its toast in `raise`.
  if (!ask) sweepQuestionToasts();
}

/** The question `at` still stands: it is the one held for the Fleet, and the Fleet is on the canvas. */
const asking = (fleetId: string, at: number) =>
  leftoversStore.getState().asks[fleetId]?.at === at && nodesStore.getState().nodes[fleetId] !== undefined && !isClosedNode(fleetId);

/** The projects whose leftovers are being cleaned up now: a second click, or a second Fleet's, waits for nothing. */
const sweeping = new Set<string>();

/** The folder the Fleet's missions work in: its mission's, else its workspace's. */
const projectOf = (fleetId: string) => missionOf(nodesStore.getState().nodes[fleetId])?.project || missionFolder(fleetId);

/**
 * The slugs of every mission a Fleet still holds in `project`: running, finished and not yet cleaned up (its own
 * clean-up takes its worktrees). "launching" while one is starting: its worktrees are being made, and are no leftovers.
 */
export function liveSlugs(project: string): string[] | "launching" {
  const slugs: string[] = [];
  for (const [id, record] of Object.entries(nodesStore.getState().nodes)) {
    const mission = missionOf(record);
    if (!mission || mission.state === "redaction" || mission.state === "plan") continue;
    const folder = mission.project || missionFolder(id);
    if (!folder || plain(folder) !== plain(project)) continue;
    if (mission.state === "lancement") return "launching";
    if (mission.slug) slugs.push(mission.slug);
  }
  return slugs;
}

/**
 * The folder of every terminal on the canvas that holds it: a worktree such a terminal is open in stays. When the
 * question is read, a finished one (an agent that reported or stopped, `finishedTerminal`) holds nothing: it is listed to
 * close (`finishedIn`). At the click, only the terminals it closed (`closed`) hold nothing: any other, one that finished
 * since the question included, is still open and holds its folder. One at work, waiting, held by a dialog, a plain shell
 * and the like keep their worktree, never closed.
 */
export function openFolders(closed?: ReadonlySet<string>): HeldOpen[] {
  const nodes = nodesStore.getState().nodes;
  return Object.entries(nodes).flatMap(([id, record]) => {
    const cwd = terminalOf(record)?.cwd;
    if (!cwd || isClosedNode(id) || (closed ? closed.has(id) : finishedTerminal(id))) return [];
    return [{ path: cwd, why: `${nodeNameOf(record) || id} is open there` }];
  });
}

/** Whether the folder `cwd` is the worktree `root` or inside it, whatever the slashes and the case (Rust's `inside`). */
const within = (cwd: string, root: string) => plain(cwd) === root || plain(cwd).startsWith(`${root}/`);

/**
 * The finished terminals (`finishedTerminal`) still in a worktree the question removes: what its Clean up closes first.
 * A worktree that stays (kept, whatever the reason) or whose folder is gone leaves its terminals as they are. A
 * worktree's folder is `<project>.worktrees/<name>`, beside the kept folder.
 */
export function finishedIn(found: Leftovers): Closing[] {
  const dir = plain(found.keptFolder).replace(/\/[^/]*$/, "");
  const roots = found.worktrees.filter((w) => !w.kept && !w.gone).map((w) => `${dir}/${plain(w.name)}`);
  if (!dir || roots.length === 0) return [];
  return Object.entries(nodesStore.getState().nodes).flatMap(([id, record]) => {
    const cwd = terminalOf(record)?.cwd;
    if (!cwd || isClosedNode(id) || !finishedTerminal(id) || !roots.some((root) => within(cwd, root))) return [];
    return [{ id, name: nodeNameOf(record) || id, cwd }];
  });
}

/**
 * Closes the terminals listed in the question that are still finished (one at work again since keeps its worktree, as at
 * every pass): stopped, waited for (a process tree holds its folder, and git keeps a worktree it is in), then off the
 * canvas of its own workspace. Their stop is no crash to tell of. The ids it closed: what did not stop in time stays, and
 * holds its folder, for the clean-up to keep its worktree.
 */
async function closeFinished(listed: readonly Closing[]): Promise<Set<string>> {
  const closing = listed.filter(({ id }) => !isClosedNode(id) && finishedTerminal(id));
  if (closing.length === 0) return new Set();
  for (const { id } of closing) nodesStore.getState().update(id, { stoppedFinished: true });
  // A chat's agent is ended in the engine, its node "running" while it is linked: it leaves once ended, as a terminal once exited.
  await endAgents(closing.map(({ id }) => id));
  const leaving = new Map<string, string[]>();
  for (const { id } of closing.filter(({ id }) => isChat(id) || !isRunning(id))) {
    const workspaceId = nodesStore.getState().nodes[id]?.workspaceId;
    if (workspaceId) leaving.set(workspaceId, [...(leaving.get(workspaceId) ?? []), id]);
  }
  const shown = canvasStore.getState().api !== null ? workspacesStore.getState().activeId : undefined;
  for (const [workspaceId, ids] of leaving) {
    if (workspaceId === shown) removeNodes(ids);
    else removeFromStoredScene(workspaceId, new Set(ids));
  }
  return new Set([...leaving.values()].flat());
}

/** Whether nothing would be done: no worktree, no branch, nothing in the trash. */
const empty = (found: Leftovers) => found.worktrees.length + found.branches.length + found.trash.length === 0;

/**
 * Whether the user's Clean up would change anything, by Rust's `clean_leftovers`: a worktree that goes (one whose folder
 * is gone too), a branch deleted, the trash emptied. What never-lose-work keeps stays kept at every pass.
 */
const changes = (found: Leftovers) => found.worktrees.some((w) => !w.kept) || found.branches.some((b) => !b.kept) || found.trash.length > 0;

/** What stays, each with why, as a click's outcome names it. */
const keptWhy = (found: Leftovers) => [...found.worktrees, ...found.branches].map(({ name, kept }) => `${name} (${kept})`);

/** Why the person's "Clean up leftovers" was refused, as their toast takes it: what to do, or git's own words. */
export interface LeftoversRefusal {
  next?: string;
  error?: string;
}

/**
 * Reads the project's leftovers and asks the user, in the Fleet's panel (a toast too while the Fleet is out of sight),
 * with Clean up and Not now. It never acts: only the user's click does (`answerLeftovers`), so no agent can clean up by
 * saying the user agreed. A second call asks again, in place of the first question. When everything left is kept, a
 * Clean up would change nothing: it asks nothing, and names what stays and why. For the Fleet's tool it answers within
 * `wait`, whatever git takes: a read that outlasts it raises the question when it ends.
 */
export async function askLeftovers(fleetId: string, askedBy?: string, wait = CLEANUP_WAIT_MS): Promise<{ text: string; refused?: true; why?: LeftoversRefusal }> {
  const project = projectOf(fleetId);
  if (!project) return { text: t().noProject, refused: true, why: { next: u().noProject } };
  if (sweeping.has(plain(project))) return { text: t().underWay, refused: true, why: { next: u().underWay } };
  const live = liveSlugs(project);
  if (live === "launching") return { text: t().launching, refused: true, why: { next: u().launchingNext } };
  const read = missionLeftovers(project, live, openFolders()).then(
    (found) => ({ found }),
    (error: unknown) => ({ error: errorText(error) }),
  );
  const ask = async () => {
    const answer = await read;
    if ("error" in answer) return { text: t().unreadable(oneLine(answer.error)), refused: true as const, why: { error: answer.error } };
    const found = answer.found;
    if (!changes(found)) {
      // No question whose Clean up changes nothing: it only led to "kept" again, and to the question again, in a loop.
      const kept = keptWhy(found);
      const text = empty(found) ? t().nothing(found.strays) : t().allKept(kept);
      // What an earlier question showed is moot (cleaned by hand, by another run, or all of it kept): its click would change
      // nothing, so it is taken back and its toast goes with it. Its asker, when another agent than this caller and still
      // on the canvas, hears it: a Fleet left waiting would ask again.
      const before = leftoversStore.getState().asks[fleetId];
      if (before) {
        setAsk(fleetId, undefined);
        if (before.askedBy && before.askedBy !== askedBy && nodesStore.getState().nodes[before.askedBy]) notify(before.askedBy, oneLine(t().withdrawn(text)));
      }
      if (!askedBy) {
        if (empty(found)) toast.info(u().nothing);
        else toast.info(u().allKept, { description: u().allKeptWhy(kept) });
      }
      return { text };
    }
    const closing = finishedIn(found);
    raise(fleetId, { at: Date.now(), project, leftovers: found, ...(closing.length > 0 ? { closing } : {}), ...(askedBy ? { askedBy } : {}) });
    const going = found.worktrees.filter((w) => !w.kept).length;
    const deleted = found.branches.filter((b) => !b.kept).length;
    return { text: t().asked(found.worktrees.length, going, found.branches.length, deleted) + (closing.length > 0 ? t().askedClosing(closing.map(({ name }) => name)) : "") };
  };
  const asked = ask();
  if (!(await outlasts(asked, wait))) return asked;
  // Still reading: the question shows when it is ready, and the Fleet hears of it then.
  void asked.then(({ text }) => {
    if (askedBy) notify(askedBy, oneLine(text));
  });
  return { text: t().reading };
}

/** Shows the question: the panel's prompt (`useLeftoversAsk`), and a toast only while the Fleet is out of sight. */
function raise(fleetId: string, request: LeftoversRequest) {
  setAsk(fleetId, request);
  const m = u();
  const { worktrees, branches } = request.leftovers;
  const closing = request.closing ?? [];
  askInToast(toastId(fleetId), fleetId, () => asking(fleetId, request.at), {
    title: m.title,
    description: m.asks(worktrees.length, branches.length, closing.length),
    action: { label: m.clean, onClick: () => void answerLeftovers(fleetId, request.at, true) },
    cancel: { label: m.notNow, onClick: () => void answerLeftovers(fleetId, request.at, false) },
  });
}

/** What the click covers: what the user was shown, by name; a branch only at the head shown. */
const chosenOf = (found: Leftovers) => ({ worktrees: found.worktrees.map((w) => w.name), branches: found.branches, trash: found.trash });

/**
 * The user's answer to the question `at`, from the panel or the toast: the only way leftovers are cleaned up. Not now
 * touches nothing. Clean up reads everything again and does only what the question showed (`missionCleanLeftovers`),
 * a live mission's worktrees never: a mission starting meanwhile refuses it. An older question does nothing.
 */
export async function answerLeftovers(fleetId: string, at: number, clean: boolean): Promise<void> {
  toast.dismiss(toastId(fleetId));
  const ask = leftoversStore.getState().asks[fleetId];
  if (!ask || ask.at !== at) return;
  const key = plain(ask.project);
  if (sweeping.has(key)) {
    toast.info(u().underWay);
    return;
  }
  setAsk(fleetId, undefined);
  const tell = (line: string) => {
    if (ask.askedBy && nodesStore.getState().nodes[ask.askedBy]) notify(ask.askedBy, oneLine(line));
  };
  if (!clean) {
    tell(t().notNow);
    return;
  }
  const live = liveSlugs(ask.project);
  if (live === "launching") {
    toastError(u().failed, { next: u().launchingNext });
    tell(t().failed(u().launching));
    return;
  }
  sweeping.add(key);
  let done: Cleanup;
  try {
    // The finished terminals the question listed close first: a terminal in a worktree keeps git from removing it.
    const closed = await closeFinished(ask.closing ?? []);
    // Read again: the wait may have been long.
    const now = liveSlugs(ask.project);
    if (now === "launching") {
      toastError(u().failed, { next: u().launchingNext });
      tell(t().failed(u().launching));
      return;
    }
    done = await missionCleanLeftovers(ask.project, now, openFolders(closed), chosenOf(ask.leftovers));
  } catch (error) {
    toastError(u().failed, { error });
    tell(t().failed(oneLine(errorText(error))));
    return;
  } finally {
    sweeping.delete(key);
  }
  showLeftovers(fleetId, done);
  const moved = done.moved ?? [];
  tell(t().done(t().result({ removed: done.removed, saved: done.saved ?? [], kept: done.kept }) + (moved.length > 0 ? messages(agentMessages).fleet.cleanedMoved(moved) : "")));
}

/**
 * What the click did, to the user: as the mission's clean-up shows it, kept on screen when anything stayed. One toast
 * per Fleet: a clean-up that runs again replaces it, it never stacks another one that has to be closed by hand.
 */
function showLeftovers(fleetId: string, done: Cleanup) {
  const m = messages(missionMessages);
  const saved = done.saved ?? [];
  const moved = done.moved ?? [];
  const { worktrees, branches } = removedCounts(done.removed);
  const left = [
    saved.length > 0 ? m.cleanedSaved(saved.length) : "",
    moved.length > 0 ? m.cleanedMoved(moved.length) : "",
    done.kept.length > 0 ? m.cleanedKept(done.kept.length, reasonsOf(done.kept)) : "",
  ].filter(Boolean);
  // As the mission's clean-up says it (`./cleanup.ts`).
  const lines = worktrees + branches === 0 || left.length === 0 ? [m.cleanedRemoved(worktrees, branches), ...left] : left;
  const kept = saved.length + moved.length + done.kept.length > 0;
  showOutcomeToast(`leftovers-done-${fleetId}`, m.leftovers.done, lines.join(" · "), kept);
}