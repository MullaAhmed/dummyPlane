import { toast } from "sonner";
import { toastError } from "@/lib/errorToast";
import { missionFleetOn, wiredBoardsOf } from "@/agents/boardLinks";
import { sceneAccess } from "@/agents/sceneAccess";
import { canvasStore } from "@/canvas/canvasStore";
import { addFleet } from "@/fleet/fleets";
import { messages } from "@/i18n";
import { notify } from "@/mission/events";
import { missionMessages } from "@/mission/messages";
import { oneLine, sameName, type Member, type Mission, type SubTask } from "@/mission/mission";
import { missionOf, setMission } from "@/mission/store";
import { kanbanNodeMessages } from "@/nodes/kanban/messages";
import type { KanbanAgentStatus, KanbanPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { moveCardWithGithub } from "./github";
import { kanbanMessages } from "./messages";
import { columnOf, updateCard, type CardDraft } from "./board";
import { namedDoneColumn } from "./githubSync";
import { doneTarget, flagCard, inProgressColumn, linkedTo, linkFleet, planRequest, setCardAgent, startCard, todoColumnOf, withBlockedColumn, withReportedColumn, withTaskCards, type CardTask } from "./missionLink";

// The Kanban node's fleet wiring: "Plan with the fleet", and its cards following the mission.

const t = () => messages(kanbanMessages);

function boardOf(nodeId: string): KanbanPayload | null {
  const record = nodesStore.getState().nodes[nodeId];
  return record?.kind === "kanban" ? record.payload : null;
}

/** The boards handed to a fleet. */
export function linkedBoards(fleetId: string): { nodeId: string; board: KanbanPayload }[] {
  return Object.entries(nodesStore.getState().nodes).flatMap(([nodeId, record]) =>
    record.kind === "kanban" && linkedTo(record.payload, fleetId) ? [{ nodeId, board: record.payload }] : [],
  );
}

/** `Mission.boardChoice` for "a board of the go-ahead's own", and the id of the last of `boardChoices`. */
export const NEW_BOARD = "new";

/** A board the mission can run on, or "New board" (`NEW_BOARD`), as the go-ahead's picker lists it. */
export interface BoardChoice {
  id: string;
  title: string;
}

/**
 * Whether the mission of `fleetId` can run on this board: a Kanban node with a column to take its cards, which no other Fleet's
 * mission under way runs (its cards are that Manager's).
 */
function usableBoard(fleetId: string, boardId: string): KanbanPayload | null {
  const board = boardOf(boardId);
  if (!board || board.columns.length === 0) return null;
  const runner = missionFleetOn(boardId);
  return runner !== null && runner !== fleetId ? null : board;
}

/**
 * The boards a Fleet's mission can run on, the default first: those handed to it ("Plan with the fleet": the mission's plan
 * may name their cards), then those the user wired to it with "+ Link" or link_agent, in the order they are drawn, then the
 * boards a mission made for itself (`KanbanPayload.missionMade`), wired the same way: a board the user attached outranks
 * one an old mission left behind, whichever wire is older. Only boards still on its canvas.
 */
function candidateBoards(fleetId: string): string[] {
  const record = nodesStore.getState().nodes[fleetId];
  const scene = record ? sceneAccess(record.workspaceId) : null;
  const onCanvas = (id: string) => scene?.elements().some((e) => e.id === id && !e.isDeleted) === true;
  const handed = linkedBoards(fleetId).map(({ nodeId }) => nodeId).filter(onCanvas);
  const wired = (wiredBoardsOf(fleetId) ?? []).map(({ nodeId }) => nodeId);
  const usable = [...new Set([...handed, ...wired])].filter((id) => usableBoard(fleetId, id) !== null);
  const left = (id: string) => !handed.includes(id) && boardOf(id)?.missionMade === true;
  return [...usable.filter((id) => !left(id)), ...usable.filter(left)];
}

/**
 * The mission ended, finished or stopped: its Fleet's link on every board handed to it is cleared, the boards are no more
 * the Fleet's. A board the user wires later is then the default (`chosenBoard`) before the board the mission made, and
 * a new "Plan with the fleet" is the only thing that outranks a wire. Called after `parkMissionCards` has read them, and
 * only at the end: not at Clean up, which a new plan runs first and would wipe a hand-over made just before. The ids of the
 * boards it clears are kept on the mission (`Mission.handedBoards`), so its task cards are found on them still (`missionBoards`).
 */
export function releaseBoards(fleetId: string): void {
  const handed = linkedBoards(fleetId).map(({ nodeId }) => nodeId);
  if (handed.length > 0) setMission(fleetId, { handedBoards: handed });
  for (const nodeId of handed) nodesStore.getState().update(nodeId, { orchestrator: undefined });
}

/**
 * The boards a mission's task cards stand on: its own (`Mission.board`), those handed to the Fleet now, and those that were
 * when the mission ended (`Mission.handedBoards`, the link on them cleared since). Only boards still on the canvas, own first.
 */
export function missionBoards(fleetId: string): { nodeId: string; board: KanbanPayload }[] {
  const found = new Map<string, { nodeId: string; board: KanbanPayload }>();
  const own = missionBoard(fleetId);
  if (own) found.set(own.nodeId, own);
  for (const entry of linkedBoards(fleetId)) found.set(entry.nodeId, entry);
  for (const nodeId of missionOf(nodesStore.getState().nodes[fleetId])?.handedBoards ?? []) {
    const board = boardOf(nodeId);
    if (board && !found.has(nodeId)) found.set(nodeId, { nodeId, board });
  }
  return [...found.values()];
}

/**
 * What the Fleet's go-ahead can run the mission on, to pick from: each board handed or wired to it (`id` its node id, `title` its
 * name), the default first, then "New board" (`NEW_BOARD`). Without a board of the kind, only "New board".
 */
export function boardChoices(fleetId: string): BoardChoice[] {
  const boards = candidateBoards(fleetId).map((id) => ({ id, title: boardOf(id)?.title || messages(kanbanNodeMessages).title }));
  return [...boards, { id: NEW_BOARD, title: messages(missionMessages).newBoard }];
}

/**
 * The board the go-ahead runs the mission on: `NEW_BOARD` when a new one is made, else a board's node id. The user's pick
 * (`setMissionBoard`) while it still stands; else the default, the first of `boardChoices`, which an overnight run takes with no one to
 * ask; else a new board. The picker shows it as the choice made, and `setUpBoard` follows it, so the two never disagree.
 */
export function chosenBoard(fleetId: string): string {
  const choice = missionOf(nodesStore.getState().nodes[fleetId])?.boardChoice;
  if (choice === NEW_BOARD) return NEW_BOARD;
  const boards = candidateBoards(fleetId);
  return choice && boards.includes(choice) ? choice : (boards[0] ?? NEW_BOARD);
}

/**
 * The ids of the cards a Fleet's first plan may name: those of the boards handed to it and of the board its go-ahead would run
 * the mission on (`chosenBoard`), so a Fleet can work off the cards of a board the user only wired. A card the plan does not name stays alone.
 * If the user then picks another board, a task that named a card of this one gets a new card on the picked board.
 */
export function plannableCards(fleetId: string): string[] {
  const chosen = chosenBoard(fleetId);
  const boards = linkedBoards(fleetId);
  const picked = chosen === NEW_BOARD || boards.some(({ nodeId }) => nodeId === chosen) ? null : boardOf(chosen);
  return [...boards.flatMap(({ board }) => Object.keys(board.cards)), ...(picked ? Object.keys(picked.cards) : [])];
}

/**
 * Records the board the user picked, before the go-ahead: a board of `boardChoices` or `NEW_BOARD`. False, nothing recorded,
 * when the mission is past its plan (its board is set up) or the board is not one the mission can run on.
 */
export function setMissionBoard(fleetId: string, boardId: string): boolean {
  const mission = missionOf(nodesStore.getState().nodes[fleetId]);
  if (!mission || (mission.state !== "redaction" && mission.state !== "plan")) return false;
  if (boardId !== NEW_BOARD && !candidateBoards(fleetId).includes(boardId)) return false;
  setMission(fleetId, { boardChoice: boardId });
  return true;
}

/** Right of the board, for a new fleet. */
function besideBoard(boardId: string) {
  const element = canvasStore.getState().api?.getSceneElements().find((e) => e.id === boardId);
  if (!element) return null;
  return { x: element.x + element.width + 80 + 320, y: element.y + 380 };
}

/**
 * "Plan with the fleet": the column is handed to `fleetId`
 * (a new one with null) and its cards typed in its terminal, as soon as it is free.
 */
export async function planWithFleet(boardId: string, columnId: string, fleetId: string | null): Promise<boolean> {
  const record = nodesStore.getState().nodes[boardId];
  const board = boardOf(boardId);
  if (!record || !board) return false;
  const text = planRequest(board, columnId, t().plan);
  if (!text) {
    toastError(t().plan.empty(board.columns.find((c) => c.id === columnId)?.title ?? ""));
    return false;
  }
  let target = fleetId;
  if (target === null) {
    const spot = besideBoard(boardId);
    target = spot ? await addFleet(record.workspaceId, spot) : null;
  }
  const fleet = target ? nodesStore.getState().nodes[target] : undefined;
  if (!target || fleet?.kind !== "fleet") return false;
  const latest = boardOf(boardId);
  if (latest) nodesStore.getState().update(boardId, { orchestrator: linkFleet(latest, target, columnId).orchestrator });
  notify(target, text);
  toast.success(t().plan.sent(fleet.payload.name));
  return true;
}

/** The project of the fleet's mission, which may not be the one on screen. */
const missionFolder = (fleetId: string) => missionOf(nodesStore.getState().nodes[fleetId])?.project;

/**
 * The board holding a card: the mission's own board first (it stays the mission's after the end clears the link), then
 * those handed to the fleet, now or before the end (`missionBoards`), so a card moved after the end is still found.
 */
function boardWithCard(fleetId: string, cardId: string): string | null {
  return missionBoards(fleetId).find(({ board }) => board.cards[cardId])?.nodeId ?? null;
}

/** The mission starts: each sub-task's card goes "In progress", its agent as a chip. `members[i]` does `plan[i]`. */
export async function startMissionCards(fleetId: string, members: readonly Member[], plan: readonly SubTask[]) {
  for (const [i, task] of plan.entries()) {
    const member = members[i];
    if (!task.card || !member) continue;
    const boardId = boardWithCard(fleetId, task.card);
    const board = boardId ? boardOf(boardId) : null;
    const started = board ? startCard(board, task.card, member.name, t().inProgress) : null;
    if (!boardId || !started) continue;
    nodesStore.getState().update(boardId, { columns: started.board.columns, cards: started.board.cards });
    await moveCardWithGithub(boardId, task.card, started.columnId, undefined, missionFolder(fleetId));
  }
}

/** The card of a sub-task, by its title, and the board holding it. */
function taskCard(fleetId: string, plan: readonly SubTask[] | undefined, task: string): { boardId: string; board: KanbanPayload; card: string } | null {
  const card = plan?.find((s) => s.title === task)?.card;
  const boardId = card ? boardWithCard(fleetId, card) : null;
  const board = boardId ? boardOf(boardId) : null;
  return card && boardId && board ? { boardId, board, card } : null;
}

function saveCards(boardId: string, before: KanbanPayload, after: KanbanPayload) {
  if (after !== before) nodesStore.getState().update(boardId, { cards: after.cards });
}

/**
 * A member's work is in the mission's branch (`mergeMember`), or has no branch to go to: its sub-task's card goes to the
 * done column, its alert cleared, and its issue follows on GitHub.
 */
export async function finishMissionCard(fleetId: string, plan: readonly SubTask[] | undefined, task: string) {
  const found = taskCard(fleetId, plan, task);
  if (!found) return;
  const agent = found.board.cards[found.card].agent;
  if (agent) saveCards(found.boardId, found.board, setCardAgent(found.board, found.card, agent));
  const target = doneTarget(boardOf(found.boardId) ?? found.board, found.card);
  if (target) await moveCardWithGithub(found.boardId, found.card, target, undefined, missionFolder(fleetId));
}

/**
 * A member reported done: its card says so, in a "Reported, not merged" column, until its branch is merged: Done is the
 * merge's (`finishMissionCard`), or a card would stand in Done with its work on a branch nobody merged (12 Nov, dummyPlane:
 * four cards Done right after their reports, the branches unmerged). A mission with no branch has nothing to merge, and
 * the report ends it.
 */
export async function reportedMissionCard(fleetId: string, plan: readonly SubTask[] | undefined, task: string) {
  const mission = missionOf(nodesStore.getState().nodes[fleetId]);
  const merged = mission?.members.some((m) => m.task === task && !m.handedTo && m.merged === true);
  if (!mission?.worktree || merged) return finishMissionCard(fleetId, plan, task);
  const found = taskCard(fleetId, plan, task);
  if (!found) return;
  const agent = found.board.cards[found.card].agent;
  const cleared = agent ? setCardAgent(found.board, found.card, agent) : found.board;
  const placed = withReportedColumn(cleared, t().reported);
  nodesStore.getState().update(found.boardId, { columns: placed.board.columns, cards: placed.board.cards });
  if (columnOf(placed.board, found.card)?.id !== placed.columnId) await moveCardWithGithub(found.boardId, found.card, placed.columnId, undefined, missionFolder(fleetId));
}

/**
 * A member reported blocked or failed: its chip on alert. On a board a Manager runs, the card goes to the
 * "Blocked" column (made before the done column if the board has none); on a mission run the old way it
 * stays "In progress".
 */
export async function flagMissionCard(fleetId: string, plan: readonly SubTask[] | undefined, task: string, status: KanbanAgentStatus) {
  const found = taskCard(fleetId, plan, task);
  if (!found) return;
  const flagged = flagCard(found.board, found.card, status);
  if (!missionOf(nodesStore.getState().nodes[fleetId])?.manager) {
    saveCards(found.boardId, found.board, flagged);
    return;
  }
  const placed = withBlockedColumn(flagged, t().blocked);
  nodesStore.getState().update(found.boardId, { columns: placed.board.columns, cards: placed.board.cards });
  if (columnOf(placed.board, found.card)?.id !== placed.columnId) await moveCardWithGithub(found.boardId, found.card, placed.columnId, undefined, missionFolder(fleetId));
}

/**
 * The mission ended, finished or stopped: its agents close, so a card of one of its tasks that stood "In progress"
 * has nobody on it. It goes to "Blocked" (made before the done column if the board has none), its notes saying why;
 * a card never started stays in "To do", and one reported or done stays where it is. Cards the user keeps on a
 * board for other work are none of the mission's: only its tasks' cards, on the boards handed to the fleet and on its own.
 * The boards change before the first await, GitHub follows after.
 */
export async function parkMissionCards(fleetId: string, mission: Pick<Mission, "plan" | "queue">): Promise<void> {
  const cards = new Set([...(mission.plan ?? []), ...(mission.queue ?? [])].flatMap((task) => (task.card ? [task.card] : [])));
  if (cards.size === 0) return;
  const boardIds = new Set(linkedBoards(fleetId).map(({ nodeId }) => nodeId));
  const own = missionBoard(fleetId);
  if (own) boardIds.add(own.nodeId);
  const folder = missionFolder(fleetId);
  const moving: Promise<void>[] = [];
  for (const boardId of boardIds) {
    for (const cardId of cards) {
      // Read again for each card: the first one may have made the Blocked column.
      const board = boardOf(boardId);
      const card = board?.cards[cardId];
      const inProgress = board ? inProgressColumn(board) : undefined;
      if (!board || !card || !inProgress || columnOf(board, cardId)?.id !== inProgress.id) continue;
      const note = t().parked;
      const noted = card.notes.startsWith(note) ? board : updateCard(board, cardId, { notes: card.notes ? `${note}. ${card.notes}` : note });
      const placed = withBlockedColumn(noted, t().blocked);
      nodesStore.getState().update(boardId, { columns: placed.board.columns, cards: placed.board.cards });
      moving.push(moveCardWithGithub(boardId, cardId, placed.columnId, undefined, folder));
    }
  }
  await Promise.all(moving);
}

/** `reassign`: the card's chip names the agent it went to; on a board a Manager runs, it is "In progress" again. */
export async function reassignMissionCard(fleetId: string, plan: readonly SubTask[] | undefined, task: string, agent: string) {
  const found = taskCard(fleetId, plan, task);
  if (!found) return;
  if (!missionOf(nodesStore.getState().nodes[fleetId])?.manager) {
    saveCards(found.boardId, found.board, setCardAgent(found.board, found.card, agent));
    return;
  }
  const started = startCard(found.board, found.card, agent, t().inProgress);
  if (!started) return;
  nodesStore.getState().update(found.boardId, { columns: started.board.columns, cards: started.board.cards });
  if (columnOf(started.board, found.card)?.id !== started.columnId) await moveCardWithGithub(found.boardId, found.card, started.columnId, undefined, missionFolder(fleetId));
}

/**
 * Whether a card of a board handed to the fleet (or of its mission's) stands in a column titled Done: its work is over.
 * Never the last column of a board with no such title (`doneColumn`'s fallback): a to-do column may be that one.
 */
export function cardDone(fleetId: string, cardId: string): boolean {
  const board = missionBoards(fleetId).find(({ board }) => board.cards[cardId])?.board;
  const done = board ? namedDoneColumn(board) : undefined;
  return board !== undefined && done !== undefined && columnOf(board, cardId)?.id === done.id;
}

/** The board a Manager runs the fleet's mission on, if it is still there. */
export function missionBoard(fleetId: string): { nodeId: string; board: KanbanPayload } | null {
  const boardId = missionOf(nodesStore.getState().nodes[fleetId])?.board;
  const board = boardId ? boardOf(boardId) : null;
  return boardId && board ? { nodeId: boardId, board } : null;
}

/** A mission card's notes: its task's brief, on one line. What says its role, phase and kit is its tag (`taskTag`). */
export const taskNotes = (task: CardTask) => oneLine(task.brief);

/**
 * A mission card's tag, as the mission panel says the task once: its role (the tag), and its phase and the agent preset
 * its new agent starts from (the tag's hint), the preset only when it is not the role's own name. A task with a phase or
 * a preset and no role is tagged by those. Nothing for a Generic task with none of them.
 */
export function taskTag(task: Pick<SubTask, "preset" | "role" | "phase" | "lane"> & { agent?: string }): Pick<CardDraft, "role" | "facts"> {
  const preset = task.preset && !(task.role && sameName(task.role.name, task.preset.name)) ? t().facts.preset(task.preset.name) : "";
  const facts = [task.phase ? t().facts.phase(task.phase) : "", preset].filter(Boolean).join(" · ");
  // A Generic task's lane is its tag as a role's is (docs/design/fleets.md, "Role lanes and hand-off").
  // Not a linked agent's own task: its lane is its name, which the card's agent chip says already.
  const tag = task.role?.name ?? (task.lane && !(task.agent && sameName(task.agent, task.lane)) ? task.lane : undefined);
  return { ...(tag ? { role: tag } : {}), ...(facts ? { facts } : {}) };
}

/**
 * Tasks added to a mission a Manager runs: each one without a card gets one in the board's to-do column
 * (`todoColumnOf`), its notes naming its preset (`taskNotes`). The tasks with their cards; as they were without a board.
 */
export function addTaskCards<T extends CardTask & Pick<SubTask, "preset" | "role" | "lane">>(fleetId: string, tasks: readonly T[]): T[] {
  const found = missionBoard(fleetId);
  const column = found ? todoColumnOf(found.board, fleetId) : undefined;
  if (!found || !column) return [...tasks];
  // A task handling a card of another board handed to the fleet keeps it: that card follows it.
  const elsewhere = new Set(linkedBoards(fleetId).flatMap(({ nodeId, board }) => (nodeId === found.nodeId ? [] : Object.keys(board.cards))));
  const carded = withTaskCards(found.board, column.id, tasks, undefined, (cardId) => elsewhere.has(cardId), taskNotes, taskTag);
  if (carded.board !== found.board) nodesStore.getState().update(found.nodeId, { columns: carded.board.columns, cards: carded.board.cards });
  return carded.tasks;
}

/** `move_card`: a card of the mission's board to a column; its GitHub issue follows like any move. */
export async function moveMissionCard(fleetId: string, cardId: string, columnId: string): Promise<void> {
  const found = missionBoard(fleetId);
  if (found?.board.cards[cardId]) await moveCardWithGithub(found.nodeId, cardId, columnId, undefined, missionFolder(fleetId));
}
