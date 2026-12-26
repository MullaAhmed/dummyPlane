import { toast } from "sonner";
import { toastError } from "@/lib/errorToast";
import { messages } from "@/i18n";
import {
  githubCreateIssue,
  githubDetectRepo,
  githubListIssues,
  githubListProjectItems,
  githubMoveProjectItem,
  githubProjectStatuses,
  githubSetIssueState,
  type IssueState,
} from "@/ipc/github";
import type { KanbanBoardLink, KanbanPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { projectIdOf, projectPathOf } from "@/store/places";
import { columnOf, moveCard, updateCard } from "./board";
import { githubKey, mergeGithub, normalize, remoteActionsForMove, type MoveContext, type RemoteAction } from "./githubSync";
import { kanbanMessages } from "./messages";

// The Kanban node's GitHub wiring (issue #29): `gh` runs in the project's folder.

/** Closed issues older than this are left out of a sync. */
export const CLOSED_WITHIN_DAYS = 30;

/** What the last sync learned about each board's Project: its Status options and item ids. */
const projectContexts = new Map<string, MoveContext>();

function boardOf(nodeId: string): KanbanPayload | null {
  const record = nodesStore.getState().nodes[nodeId];
  return record?.kind === "kanban" ? record.payload : null;
}

function save(nodeId: string, board: KanbanPayload) {
  nodesStore.getState().update(nodeId, board);
}

/** The folder of the project board `nodeId` is in, on screen or not, where `gh` and `git` run: another's would act on another repository. */
export function projectPath(nodeId: string): string | null {
  return projectPathOf(projectIdOf(nodesStore.getState().nodes[nodeId]?.workspaceId)) || null;
}

/** A failure told to the user: `gh` errors already say what to do (install, `gh auth login`, project scope). */
export function reportGithubError(error: unknown) {
  toastError(messages(kanbanMessages).github.failed, { error });
}

/** No project open, so no folder for `gh`: said, rather than a click doing nothing. False, as a call that did not go through. */
function noProject(): false {
  const t = messages(kanbanMessages).github;
  toastError(t.noProject, { next: t.noProjectNext });
  return false;
}

/** "owner/number" or a Project URL (…/users|orgs/owner/projects/number); null when it is neither. */
export function parseProject(text: string): KanbanBoardLink["project"] | null {
  const trimmed = text.trim();
  const url = /github\.com\/(?:orgs|users)\/([\w.-]+)\/projects\/(\d+)/.exec(trimmed);
  const short = /^([\w.-]+)\/(\d+)$/.exec(trimmed);
  const match = url ?? short;
  if (!match) return null;
  const number = Number(match[2]);
  return number > 0 ? { owner: match[1], number } : null;
}

/** The repository of the `origin` remote of board `nodeId`'s project, null when it is not on GitHub. */
export async function detectRepo(nodeId: string): Promise<string | null> {
  const path = projectPath(nodeId);
  return path ? githubDetectRepo(path) : null;
}

/** Remembers the board's repository (and Project); an empty link unlinks it. */
export function linkBoard(nodeId: string, link: KanbanBoardLink | null) {
  if (!boardOf(nodeId)) return;
  projectContexts.delete(nodeId);
  // `update` merges: an unlink sets the field to undefined, which the saved JSON drops.
  nodesStore.getState().update(nodeId, { github: link ?? undefined });
}

async function loadProject(path: string, project: NonNullable<KanbanBoardLink["project"]>) {
  const [{ items, totalCount }, statuses] = await Promise.all([
    githubListProjectItems(path, project.owner, project.number),
    githubProjectStatuses(path, project.owner, project.number),
  ]);
  const projectItemIdByKey: Record<string, string> = {};
  for (const item of items) {
    if (item.content.repo !== null && item.content.number !== null) {
      projectItemIdByKey[githubKey(item.content.repo, item.content.number)] = item.id;
    }
  }
  return { items, totalCount, statuses, context: { projectStatuses: statuses, projectItemIdByKey } satisfies MoveContext };
}

/** "Sync": issues (and Project items) merged into the board. True when it went through; a list GitHub cut is told. */
export async function syncBoard(nodeId: string): Promise<boolean> {
  const link = boardOf(nodeId)?.github;
  const path = projectPath(nodeId);
  if (!link) return false;
  if (!path) return noProject();
  try {
    const { issues, cut } = await githubListIssues(path, link.repo, CLOSED_WITHIN_DAYS);
    const project = link.project ? await loadProject(path, link.project) : null;
    // Read again: the board may have changed while gh answered.
    const board = boardOf(nodeId);
    if (!board) return false;
    if (project) projectContexts.set(nodeId, project.context);
    save(nodeId, mergeGithub(board, { repo: link.repo, issues, projectItems: project?.items, projectStatuses: project?.statuses }));
    const t = messages(kanbanMessages).github;
    toast.success(t.synced(link.repo));
    if (cut) toast.warning(t.issuesCut, { description: t.issuesCutNext(link.repo) });
    if (project && project.items.length < project.totalCount) toast.warning(t.itemsCut, { description: t.itemsCutNext(project.items.length, project.totalCount) });
    return true;
  } catch (error) {
    reportGithubError(error);
    return false;
  }
}

/**
 * The Project context of a board, read from GitHub when no sync brought it yet, or again when it lacks the issue
 * (`githubKey`) moved to a Status column: one that joined the Project since would not follow, and the next sync take
 * its card back. A move to any other column changes no Status.
 */
async function moveContext(nodeId: string, path: string, link: KanbanBoardLink | undefined, issue: string, column: string): Promise<MoveContext> {
  if (!link?.project) return {};
  const known = projectContexts.get(nodeId);
  const toStatus = known?.projectStatuses?.some((status) => normalize(status) === normalize(column));
  if (known && (known.projectItemIdByKey?.[issue] !== undefined || !toStatus)) return known;
  const { context } = await loadProject(path, link.project);
  projectContexts.set(nodeId, context);
  return context;
}

async function run(path: string, link: KanbanBoardLink | undefined, action: RemoteAction) {
  if (action.type === "setIssueState") return githubSetIssueState(path, action.repo, action.number, action.state);
  if (link?.project) return githubMoveProjectItem(path, link.project.owner, link.project.number, action.itemId, action.status);
}

/**
 * Each board's moves as they reach GitHub, one after the other in the order they were made: two quick moves of a
 * card would otherwise race there, and GitHub keep whichever call ended last.
 */
const githubQueues = new Map<string, Promise<void>>();

/**
 * Moves a card; a linked card's issue (and Project item) follows on GitHub.
 * The card lands at once; the remote actions are decided on the board before
 * the move, with the issue's state the earlier moves left; a failure is
 * told, and the card stays where it was dropped. `folder` is where `gh` runs
 * for a mission, which goes on while the user is in another project. `onFail`: told too when GitHub did not follow, by who
 * made the move elsewhere than at the PC.
 */
export async function moveCardWithGithub(nodeId: string, cardId: string, toColumnId: string, index?: number, folder?: string, onFail?: () => void) {
  const before = boardOf(nodeId);
  if (!before) return;
  save(nodeId, moveCard(before, cardId, toColumnId, index));
  // A place within its column changes nothing on GitHub: the Project is not read for it, nor its failure told.
  const linked = before.cards[cardId]?.github !== undefined && columnOf(before, cardId)?.id !== toColumnId;
  if (!linked) return;
  // No folder for `gh`: the card stays moved, and the user is told its issue did not follow.
  const path = folder ?? projectPath(nodeId);
  if (!path) {
    noProject();
    return onFail?.();
  }
  const follow = () => followOnGithub(nodeId, cardId, toColumnId, before, path, onFail);
  const queued = (githubQueues.get(nodeId) ?? Promise.resolve()).then(follow, follow);
  githubQueues.set(nodeId, queued);
  await queued;
}

async function followOnGithub(nodeId: string, cardId: string, toColumnId: string, before: KanbanPayload, path: string, onFail?: () => void) {
  const link = boardOf(nodeId)?.cards[cardId]?.github;
  const decided = link ? updateCard(before, cardId, { github: link }) : before;
  const issue = decided.cards[cardId]?.github;
  let actions: RemoteAction[];
  let failure: unknown = null;
  try {
    const column = before.columns.find((c) => c.id === toColumnId)?.title ?? "";
    const context = await moveContext(nodeId, path, before.github, issue ? githubKey(issue.repo, issue.number) : "", column);
    actions = remoteActionsForMove(decided, cardId, toColumnId, context);
  } catch (error) {
    failure = error;
    // Without the Project, the issue's state still follows.
    actions = remoteActionsForMove(decided, cardId, toColumnId);
  }
  for (const action of actions) {
    try {
      await run(path, before.github, action);
      if (action.type === "setIssueState") setIssueState(nodeId, cardId, action.state);
    } catch (error) {
      failure ??= error;
    }
  }
  if (failure === null) return;
  reportGithubError(failure);
  onFail?.();
}

function setIssueState(nodeId: string, cardId: string, state: IssueState) {
  const board = boardOf(nodeId);
  const link = board?.cards[cardId]?.github;
  if (board && link) save(nodeId, updateCard(board, cardId, { github: { ...link, state } }));
}

/** The issues being made, by board and card. */
const making = new Map<string, Promise<boolean>>();

/**
 * "Create the issue on GitHub": the card's title and notes become an issue of the board's repository. Asked again while it
 * is being made, from the PC or a browser, it is the same one: a card has one issue.
 */
export function createIssueForCard(nodeId: string, cardId: string): Promise<boolean> {
  const key = JSON.stringify([nodeId, cardId]);
  const made = making.get(key) ?? createIssue(nodeId, cardId).finally(() => making.delete(key));
  making.set(key, made);
  return made;
}

async function createIssue(nodeId: string, cardId: string): Promise<boolean> {
  const board = boardOf(nodeId);
  const card = board?.cards[cardId];
  const repo = board?.github?.repo;
  const path = projectPath(nodeId);
  if (!card || card.github || !repo) return false;
  if (!path) return noProject();
  try {
    const created = await githubCreateIssue(path, repo, card.title, card.notes);
    const latest = boardOf(nodeId);
    if (!latest?.cards[cardId]) return false;
    save(nodeId, updateCard(latest, cardId, { github: { repo, number: created.number, url: created.url, state: "open" } }));
    toast.success(messages(kanbanMessages).github.created(created.number));
    return true;
  } catch (error) {
    reportGithubError(error);
    return false;
  }
}
