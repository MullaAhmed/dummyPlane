import { toast } from "sonner";
import { viewportCenter } from "@/agents/placement";
import { canvasOnScreen } from "@/canvas/canvasOnScreen";
import { canvasStore } from "@/canvas/canvasStore";
import { showOnCanvas } from "@/chat/chatViewStore";
import { draftInView } from "@/chat/client/worktreeDraft";
import { addChat } from "@/engine/placeChat";
import { NO_AGENT, worktreeMake } from "@/ipc/worktree";
import { toastError } from "@/lib/errorToast";
import { errorText } from "@/lib/format";
import { currentWorkArea } from "@/shell/lane";
import { projectIdOf } from "@/store/places";
import { screenCanvasId, screenTabId } from "@/store/screen";
import { projectsStore } from "@/store/projects";
import { workspaceFolder } from "@/store/workspaceFolder";
import { fileName } from "../folders";
import { worktreeApproveSetup, worktreeRunSetup, worktreeSetupCommands } from "../ipc";
import { ensureSetupApproved } from "../setupApproval";
import { freshStore, type FreshState, type SetupLeft } from "./freshStore";
import { freshMessages as t } from "./messages";

const set = (state: FreshState | null) => freshStore.setState({ state });
const shown = () => freshStore.getState().shown;

/** Makes the worktree on `branch` from `base`, runs the project's commands the person said yes to, then opens the chat in it. */
export async function makeFresh({ words, branch, base }: { words: string; branch: string; base: string }): Promise<void> {
  // The window opens from Settings too: the chat's card goes on a canvas, the last one shown then.
  if (screenCanvasId() === null && !(await canvasOnScreen())) return;
  const workspaceId = screenTabId();
  if (workspaceId === null) return;
  const folder = workspaceFolder(workspaceId);
  set({ step: "making", words, branch });
  let cwd: string;
  try {
    cwd = (await worktreeMake(folder, NO_AGENT, branch.split("/").pop() ?? branch, branch, base)).path;
  } catch (error) {
    console.warn("no worktree made", error);
    set({ step: "failed", words, error: errorText(error) });
    if (!shown()) toastError(t.failed, { error });
    return;
  }
  set({ step: "asking", words, branch });
  const left = await setUp(projectIdOf(workspaceId), folder, cwd, () => set({ step: "running", words, branch }));
  if (!left) return openIn({ workspaceId, words, branch, cwd });
  set({ step: "left", words, branch, cwd, workspaceId, left });
  if (!shown()) toast.warning(t.needsYou(branch), { duration: Infinity, action: { label: t.look, onClick: () => freshStore.setState({ shown: true }) } });
}

/** The project's commands in the new worktree, none of them before a yes to its exact text. Null: all ran, or there are none. */
async function setUp(projectId: string | null, folder: string, cwd: string, running: () => void): Promise<SetupLeft | null> {
  const project = projectsStore.getState().projects.find(({ id }) => id === projectId)?.name ?? fileName(folder);
  const asked = await ensureSetupApproved({ project, read: () => worktreeSetupCommands(folder), approve: (commands) => worktreeApproveSetup(folder, commands) });
  if (asked.status === "cancelled") return { why: "declined" };
  if (asked.status === "blocked") return { why: "blocked", output: asked.message };
  try {
    running();
    const stopped = (await worktreeRunSetup(folder, cwd)).find(({ ok }) => !ok);
    return stopped ? { why: "stopped", command: stopped.command, output: stopped.output } : null;
  } catch (error) {
    return { why: "blocked", output: errorText(error) };
  }
}

/**
 * The person stays in the view they are in. In the Chat view: its page's empty field, told the folder, and the card
 * comes with the first message (`@/chat/client/worktreeDraft`). Else the card on the canvas they asked from, shown unless
 * they put the window away: it has no thread in the engine before its first message, so only the card can be written in.
 */
export async function openIn({ workspaceId, words, branch, cwd }: { workspaceId: string; words: string; branch: string; cwd: string }): Promise<void> {
  const here = shown();
  set({ step: "opening", words, branch });
  try {
    if (here && draftInView({ workspaceId, branch, cwd, words })) return freshStore.setState({ state: null, shown: false });
    const nodeId = await addChat(workspaceId, viewportCenter(canvasStore.getState().view, currentWorkArea()), { cwd, title: words });
    if (!nodeId) throw new Error(cwd);
    freshStore.setState({ state: null, shown: false });
    if (here) showOnCanvas(nodeId);
    else toast.success(t.ready(branch), { action: { label: t.open, onClick: () => showOnCanvas(nodeId) } });
  } catch (error) {
    console.warn("no chat in the new worktree", error);
    freshStore.setState({ state: null, shown: false });
    toastError(t.openFailed, { error });
  }
}
