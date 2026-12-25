import type { ChangeLine } from "@/agents/changeLine";
import { agentChanged } from "@/agents/agentChanges";
import { pauseAgents } from "@/agents/broadcast";
import { talk } from "@/agents/talkWires";
import { messages } from "@/i18n";
import { columnOf } from "@/kanban/board";
import { missionBoards } from "@/kanban/fleetBoards";
import { moveCardWithGithub } from "@/kanban/github";
import { todoColumnOf } from "@/kanban/missionLink";
import { restoreRemovedCard } from "@/kanban/undoable";
import { deletedSnapshot, deletedSnapshots, keptTasks, rememberDropped, taskOfCard } from "@/mission/boardEdits";
import { managerNameOf } from "@/mission/manager";
import { queuedTask, sameName, type Member, type Mission, type QueuedTask, type SubTask } from "@/mission/mission";
import { pumpQueue } from "@/mission/queue";
import { isLane, laneTarget, retargeted } from "@/mission/laneTarget";
import { setMission, spawnedUnder, updateMember } from "@/mission/store";
import { taskIn } from "@/mission/waits";
import { stopTerminal } from "@/nodes/terminal/registry";
import type { KanbanCard, KanbanPayload } from "@/nodes/types";
import { nodeNameOf, nodesStore } from "@/store/nodes";
import { isRunning } from "@/store/terminalStatus";
import { refused, said, type ToolResult } from "./agentTools";
import { editMessages } from "./editMessages";
import { agentMessages } from "./messages";

/**
 * A mission's Manager decides what follows an agent's change to its board (`@/mission/boardEdits`): `requeue_task` puts
 * a task back in the queue, first in line, `drop_task` takes one out of the mission, `restore_board_card` puts back a
 * card an agent deleted. Each tells the user once with a notice and no Undo (a stopped agent cannot go on from where it
 * was, and a restore is itself an undo). Every write is made before the first wait: the mission is read once.
 */

const d = () => messages(editMessages).decide;

function boardNow(nodeId: string): KanbanPayload | null {
  const record = nodesStore.getState().nodes[nodeId];
  return record?.kind === "kanban" ? record.payload : null;
}

/** A task as a decision finds it: waiting in the queue, in the plan (its latest entry), or kept since the mission let it go. */
type Found = { from: "queue"; task: QueuedTask } | { from: "plan"; task: QueuedTask; planned: SubTask } | { from: "kept"; task: QueuedTask };

/**
 * The task `raw` names, among all the mission's at once: its exact title first (the queue's, then the plan's, then one
 * kept, `withKept`), else the id of its card in the same order, else the start of one title only. A title that starts
 * another's ("Login" and "Login tests") is that task, never the other.
 */
function resolve(fleetId: string, mission: Mission, raw: string, withKept: boolean): Found | undefined {
  const all: Found[] = [
    ...(mission.queue ?? []).map((task): Found => ({ from: "queue", task })),
    ...[...(mission.plan ?? [])].reverse().map((planned): Found => ({ from: "plan", task: queuedTask(planned), planned })),
    ...(withKept ? keptTasks(fleetId) : []).map((task): Found => ({ from: "kept", task })),
  ];
  const exact = all.find(({ task }) => sameName(task.title, raw)) ?? all.find(({ task }) => task.card === raw);
  if (exact) return exact;
  const starts = all.filter(({ task }) => task.title.toLowerCase().startsWith(raw.toLowerCase()));
  return starts.length > 0 && new Set(starts.map(({ task }) => task.title.toLowerCase())).size === 1 ? starts[0] : undefined;
}

/** The waiting tasks that wait for `title`, as `"Title"` joined. */
const waitingFor = (mission: Mission, title: string) =>
  (mission.queue ?? []).filter((queued) => queued.waitsFor?.some((name) => sameName(name, title))).map((queued) => `"${queued.title}"`);

/** The agent of the team on a task now: not handed over nor abandoned, the latest when several were. */
const holderOf = (mission: Mission, title: string): Member | undefined => [...mission.members].reverse().find((m) => !m.handedTo && !m.abandoned && sameName(m.task, title));

/** The mission's tasks, waiting then planned, each once, for a refusal. */
function taskTitles(mission: Mission): string {
  const titles = [...(mission.queue ?? []), ...(mission.plan ?? [])].map((task) => task.title);
  return titles.filter((title, i) => titles.findIndex((other) => sameName(other, title)) === i).map((title) => `"${title}"`).join(", ");
}

/** The Manager's name, as the notices say it. */
const actorOf = (fleetId: string, managerId: string) => nodeNameOf(nodesStore.getState().nodes[managerId]) || managerNameOf(fleetId);

/** The user hears it once: a notice with no Undo, about the board when a card is concerned. */
function tell(fleetId: string, managerId: string, text: ChangeLine, boardId?: string) {
  const workspaceId = nodesStore.getState().nodes[managerId]?.workspaceId ?? nodesStore.getState().nodes[fleetId]?.workspaceId;
  if (!workspaceId) return;
  agentChanged({ agentId: managerId, workspaceId, ...(boardId ? { nodeId: boardId } : {}), text });
}

/**
 * An agent of the team leaves its task: abandoned at once, so that it holds no seat (`@/mission/active`), that its exit
 * is no crash to tell (`@/mission/events`), that its branch is not merged and that nobody hands its task on; its
 * terminal and its own sub-agents' are marked stopped by dummyPlane before they stop. A linked agent, the user's own,
 * keeps its terminal. Returns the stop itself, to run once every write is made: interrupted, then stopped.
 */
function leaving(fleetId: string, member: Member): () => Promise<void> {
  updateMember(fleetId, member.nodeId, { abandoned: true });
  const family = member.linked ? [] : [member.nodeId, ...spawnedUnder(member.nodeId)].filter((id) => isRunning(id));
  for (const id of family) nodesStore.getState().update(id, { stoppedFinished: true });
  return async () => {
    await pauseAgents([member.nodeId], "agent").catch(() => 0);
    for (const id of family) stopTerminal(id);
  };
}

/** What the answer and the notice say of the agent that left the task. */
const leftClauses = (member: Member | undefined) =>
  member
    ? { answer: member.linked ? d().interrupted(member.name) : d().stopped(member.name), notice: messages(editMessages).change.left(member.name, member.linked) }
    : { answer: "", notice: "" };

/** Where a task's card stands now, on the mission's boards. */
const boardWith = (fleetId: string, cardId: string) => missionBoards(fleetId).find(({ board }) => board.cards[cardId]) ?? null;

/** The card without its agent chip nor its alert. */
function withoutChip(card: KanbanCard): KanbanCard {
  const { agent: _agent, agentStatus: _status, ...rest } = card;
  return rest;
}

/**
 * A re-queued task's card: back with its id if an agent deleted it (in its column, so that a linked issue follows the
 * move; in the to-do column when that one is gone too), then at the top of its board's to-do column, its agent chip
 * cleared. The card lands at once (`moveCardWithGithub` saves before its first wait), out of Done before the queue
 * settles. What the answer says, and the board it is on.
 */
function cardToTop(fleetId: string, mission: Mission, cardId: string): { said: string; boardId?: string } {
  let found = boardWith(fleetId, cardId);
  let back = false;
  if (!found) {
    const kept = deletedSnapshot(fleetId, cardId);
    const board = kept?.card.id === cardId ? boardNow(kept.boardId) : null;
    const todo = board ? todoColumnOf(board, fleetId) : undefined;
    if (!kept || !board || !todo) return { said: d().cardLost(kept?.card.title ?? cardId) };
    const stays = board.columns.some((c) => c.id === kept.columnId);
    if (restoreRemovedCard(kept.boardId, kept.card, stays ? kept.columnId : todo.id, stays ? kept.index : 0, kept.known) !== "back") return { said: d().cardLost(kept.card.title) };
    const restored = boardNow(kept.boardId);
    if (!restored) return { said: d().cardLost(kept.card.title) };
    found = { nodeId: kept.boardId, board: restored };
    back = true;
  }
  const { nodeId, board } = found;
  const card = board.cards[cardId];
  const todo = todoColumnOf(board, fleetId);
  if (!todo) return { said: d().cardLost(card.title), boardId: nodeId };
  if (card.agent !== undefined || card.agentStatus !== undefined) nodesStore.getState().update(nodeId, { cards: { ...board.cards, [cardId]: withoutChip(card) } });
  void moveCardWithGithub(nodeId, cardId, todo.id, 0, mission.project).catch(() => undefined);
  return { said: d().cardTop(card.title, todo.title, back), boardId: nodeId };
}

/**
 * `requeue_task`: a task back in the queue, first in line, from the queue, else the plan, else what the mission let go
 * of this session (`keptTask`: dropped, or settled while its card stood in Done). An agent on it is stopped and leaves
 * it, unless its work is merged already. Its card comes back if an agent deleted it, then goes to the top of To do.
 */
export async function requeueTask(fleetId: string, managerId: string, mission: Mission, args: Record<string, unknown>): Promise<ToolResult> {
  if (mission.state !== "en_cours") return refused(messages(agentMessages).fleet.noMission);
  const raw = typeof args.task === "string" ? args.task.trim() : "";
  if (!raw) return refused(d().taskMissing);
  const found = resolve(fleetId, mission, raw, true);
  if (!found) return refused(d().taskUnknown(raw, taskTitles(mission)));
  // Sent to a lane (ping-pong settled by the Manager, docs/design/fleets.md): it waits first there, its hand-offs kept.
  const laneAsked = typeof args.lane === "string" ? args.lane.trim() : "";
  let task = found.task;
  if (laneAsked) {
    const target = await laneTarget(fleetId, mission, laneAsked);
    if (!isLane(target)) return refused(target.why === "unread" ? messages(agentMessages).handOff.rosterUnread : d().laneUnknown(laneAsked, target.lanes));
    task = retargeted(task, target);
  }
  const holder = found.from === "plan" ? holderOf(mission, found.planned.title) : undefined;
  // Its work merged, the agent is through with it: the task is done anew on top of it.
  const leaves = holder && !holder.merged ? holder : undefined;
  setMission(fleetId, { queue: [task, ...(mission.queue ?? []).filter((queued) => !sameName(queued.title, task.title))] });
  const stop = leaves ? leaving(fleetId, leaves) : undefined;
  const card = task.card ? cardToTop(fleetId, mission, task.card) : undefined;
  if (card?.boardId) talk(managerId, card.boardId);
  const left = leftClauses(leaves);
  tell(fleetId, managerId, messages(editMessages).change.taskRequeued(actorOf(fleetId, managerId), task.title, left.notice), card?.boardId);
  await stop?.();
  void pumpQueue(fleetId);
  const merged = holder?.merged ? d().mergedKept(holder.name) : "";
  return said([d().requeued(task.title), left.answer, merged, card?.said ?? ""].filter(Boolean).join(" "));
}

/**
 * `drop_task`: a waiting task leaves the queue (kept for `requeue_task`); a task an agent holds has that agent stopped,
 * and nobody takes it up. Its card stays where it is. A task done or merged is refused: nothing of it is undone.
 */
export async function dropTask(fleetId: string, managerId: string, mission: Mission, args: Record<string, unknown>): Promise<ToolResult> {
  if (mission.state !== "en_cours") return refused(messages(agentMessages).fleet.noMission);
  const raw = typeof args.task === "string" ? args.task.trim() : "";
  if (!raw) return refused(d().taskMissing);
  const actor = actorOf(fleetId, managerId);
  const found = resolve(fleetId, mission, raw, false);
  if (!found) return refused(d().taskUnknown(raw, taskTitles(mission)));
  if (found.from === "queue") {
    const waiting = found.task;
    // Those waiting for it would start without its work, as an amendment's drop would let them (`waitedGone`).
    const waiters = waitingFor(mission, waiting.title).filter((title) => title !== `"${waiting.title}"`);
    if (waiters.length > 0) return refused(d().dropWaitedFor(waiting.title, waiters.join(", "), waiters.length));
    setMission(fleetId, { queue: (mission.queue ?? []).filter((queued) => queued !== waiting) });
    rememberDropped(fleetId, waiting);
    const card = cardStays(fleetId, waiting.card);
    if (card.boardId) talk(managerId, card.boardId);
    tell(fleetId, managerId, messages(editMessages).change.taskDropped(actor, waiting.title, ""), card.boardId);
    return said([d().droppedWaiting(waiting.title), card.said].filter(Boolean).join(" "));
  }
  if (found.from !== "plan") return refused(d().taskUnknown(raw, taskTitles(mission)));
  const { planned } = found;
  const holder = holderOf(mission, planned.title);
  if (!holder) return refused(taskIn(mission, planned.title) ? d().dropMerged(planned.title) : d().dropNobody(planned.title));
  if (holder.merged) return refused(d().dropMerged(planned.title));
  if (holder.report?.status === "termine") return refused(d().dropDone(planned.title, holder.name));
  const stop = leaving(fleetId, holder);
  const card = cardStays(fleetId, planned.card);
  if (card.boardId) talk(managerId, card.boardId);
  const left = leftClauses(holder);
  tell(fleetId, managerId, messages(editMessages).change.taskDropped(actor, planned.title, left.notice), card.boardId);
  const waitedBy = waitingFor(mission, planned.title);
  await stop();
  // Its seat is free: the next task may start.
  void pumpQueue(fleetId);
  return said([d().droppedHeld(planned.title), left.answer, card.said, waitedBy.length > 0 ? d().waitedBy(waitedBy.join(", ")) : ""].filter(Boolean).join(" "));
}

/** A dropped task's card, where it stays: what the answer says of it, and its board. */
function cardStays(fleetId: string, cardId: string | undefined): { said: string; boardId?: string } {
  const found = cardId ? boardWith(fleetId, cardId) : null;
  const column = found && cardId ? columnOf(found.board, cardId) : undefined;
  return found && cardId && column ? { said: d().cardStays(found.board.cards[cardId].title, column.title), boardId: found.nodeId } : { said: "" };
}

/**
 * `restore_board_card`: a card an agent deleted from the mission's board since its go-ahead, alone or with its column,
 * back with its id, so that its task keeps it: in its column at its place, else at the end of the to-do column.
 */
export function restoreBoardCard(fleetId: string, managerId: string, mission: Mission, args: Record<string, unknown>): ToolResult {
  if (mission.state !== "en_cours") return refused(messages(agentMessages).fleet.noMission);
  const raw = typeof args.card === "string" ? args.card.trim() : "";
  if (!raw) return refused(d().cardMissing);
  const kept = deletedSnapshot(fleetId, raw);
  if (!kept) {
    const gone = deletedSnapshots(fleetId).filter((snapshot) => !boardWith(fleetId, snapshot.card.id) && !boardNow(snapshot.boardId)?.cards[snapshot.card.id]);
    return refused(d().notDeleted(raw, gone.map((snapshot) => `"${snapshot.card.title}" (${snapshot.card.id})`).join(", ")));
  }
  const { card } = kept;
  const board = boardNow(kept.boardId);
  const standing = boardWith(fleetId, card.id) ?? (board?.cards[card.id] ? { nodeId: kept.boardId, board } : null);
  if (standing) return refused(d().already(card.title, columnOf(standing.board, card.id)?.title ?? "?"));
  if (!board) return refused(d().boardGone(card.title));
  const stays = board.columns.some((c) => c.id === kept.columnId);
  const todo = stays ? undefined : todoColumnOf(board, fleetId);
  const columnId = stays ? kept.columnId : todo?.id;
  if (!columnId) return refused(d().noColumn(card.title));
  const index = stays ? kept.index : (todo?.cardIds.length ?? 0);
  switch (restoreRemovedCard(kept.boardId, card, columnId, index, kept.known)) {
    case "no-board":
      return refused(d().boardGone(card.title));
    case "no-column":
      return refused(d().noColumn(card.title));
    case "already":
      return refused(d().already(card.title, columnOf(boardNow(kept.boardId) ?? board, card.id)?.title ?? "?"));
    case "back":
      break;
  }
  talk(managerId, kept.boardId);
  tell(fleetId, managerId, messages(editMessages).change.cardRestored(actorOf(fleetId, managerId), card.title), kept.boardId);
  const now = boardNow(kept.boardId);
  const column = now?.columns.find((c) => c.id === columnId);
  const placed = stays ? d().restored(card.title, column?.title ?? "?", (column?.cardIds.indexOf(card.id) ?? 0) + 1) : d().restoredTodo(card.title, column?.title ?? "?");
  const task = taskOfCard(fleetId, card.id);
  return said([placed, task ? d().restoredTask(task.title) : ""].filter(Boolean).join(" "));
}
