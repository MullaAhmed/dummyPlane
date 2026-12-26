import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import { cn } from "@/lib/utils";
import { Calendar, ChevronRight, CircleDot, KanbanSquare, MoreHorizontal, Plus, RefreshCw, SignalHigh, SignalLow, SignalMedium, type LucideIcon } from "lucide-react";
import { openUrl } from "@/host";
import { toast } from "sonner";
import { Figures } from "@/components/Figures";
import { Button } from "@/components/ui/button";
import { GreyedItem } from "@/menus/GreyedItem";
import { GreyedHint } from "@/shell/GreyedHint";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMessages } from "@/i18n";
import { AGENTS } from "@/agents/catalog";
import {
  addCard,
  addColumn,
  cardText,
  dueOf,
  dueState,
  renameColumn,
  updateCard,
  type CardDraft,
  type DuePreset,
} from "@/kanban/board";
import { useBoardAgents, type BoardAgents, type CarrierView, type HolderView } from "@/kanban/carrierState";
import { keptActive } from "@/canvas/keptActive";
import { withBoardWidth } from "@/kanban/place";
import { removeCardUndoable as removeCardWithUndo, removeColumnUndoable as removeColumnWithUndo } from "@/kanban/undoable";
import { kanbanWidth } from "@/kanban/width";
import { missionRunsBoard } from "@/agents/boardLinks";
import { removeNodes } from "@/agents/nodeRemoval";
import { releaseToCanvas } from "@/canvas/canvasFocus";
import { useInFoldedGroup } from "@/nodes/foldedGroup";
import { copyNodeLink } from "@/nodes/copyLink";
import { nodesMessages } from "@/nodes/messages";
import { canvasStore, useCanvas } from "@/canvas/canvasStore";
import { useEntrance } from "@/canvas/entranceSignal";
import { nodeKindOf } from "@/canvas/nodeElement";
import { endCardDrag, sendCardToTerminal, startCardDrag } from "@/kanban/dropOnTerminal";
import { createIssueForCard, detectRepo, linkBoard, moveCardWithGithub, parseProject, syncBoard } from "@/kanban/github";
import { namedDoneColumn } from "@/kanban/githubSync";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { AccentButton, Hint, IconButton, QuietButton } from "@/shell/buttons";
import { nodesStore, terminalOf, useNodes } from "@/store/nodes";
import { uiStore } from "@/store/ui";
import { KANBAN_PRIORITIES, type KanbanBoardLink, type KanbanCard, type KanbanColumn, type KanbanPayload, type KanbanPriority } from "@/nodes/types";
import { AgentChip, CHIP, Tag } from "./AgentChip";
import { kanbanBoardMessages } from "./boardMessages";
import { KANBAN_CARD_MIME } from "./drag";
import { kanbanNodeMessages } from "./messages";
import { PlanMenu } from "./PlanMenu";

export { KANBAN_CARD_MIME } from "./drag";

type Messages = typeof kanbanNodeMessages;

/**
 * A priority's mark: bars that fill as it grows, in the chip's own ink. Not a dot, which is an agent's status,
 * and not the status colours (ok, wait, danger), which would read as one.
 */
const PRIORITY_MARK: Record<Exclude<KanbanPriority, "none">, LucideIcon> = {
  low: SignalLow,
  medium: SignalMedium,
  high: SignalHigh,
};

function PriorityMark({ priority }: { priority: KanbanPriority }) {
  if (priority === "none") return null;
  const Mark = PRIORITY_MARK[priority];
  return <Mark aria-hidden data-priority-mark className="size-3 shrink-0" />;
}

type Editing = { mode: "new"; columnId: string } | { mode: "edit"; cardId: string };

/** A choice of the card dialog: a hairline, filled with the soft ink once chosen. The due dates and the priorities share it. */
const CHOICE =
  "gap-1.5 border-dp-line px-2";

/** Where a dragged card would land; where a card moved from the keyboard lands. */
interface DropSpot {
  columnId: string;
  index: number;
}

/** The keyboard's alternative to a drag (WCAG 2.5.7): Alt and an arrow move the card a column or a place. */
export type CardStep = "left" | "right" | "up" | "down";

const STEP_KEYS: Record<string, CardStep> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };

/** The terminals of the canvas the board is on: where a drop could send a card. */
function sceneTerminals(): { id: string; name: string }[] {
  const elements = canvasStore.getState().api?.getSceneElements() ?? [];
  const nodes = nodesStore.getState().nodes;
  return elements
    .filter((e) => !e.isDeleted && nodeKindOf(e) === "terminal")
    .flatMap((e) => {
      const payload = terminalOf(nodes[e.id]);
      return payload ? [{ id: e.id, name: payload.name || payload.title || AGENTS[payload.agent].label }] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The board as it is now, read when acting rather than when rendered. */
function currentBoard(nodeId: string): KanbanPayload | null {
  const record = nodesStore.getState().nodes[nodeId];
  return record?.kind === "kanban" ? record.payload : null;
}

function commit(nodeId: string, change: (board: KanbanPayload) => KanbanPayload) {
  const board = currentBoard(nodeId);
  if (!board) return;
  const next = change(board);
  if (next !== board) nodesStore.getState().update(nodeId, { columns: next.columns, cards: next.cards });
}

/**
 * Deletes a column and its cards, or a card, at once, and offers to take it back (`@/kanban/undoable`): a node's
 * payload is outside the canvas's undo history. The undo puts back what was removed, where it was, without undoing
 * what changed since.
 */
function removeColumnUndoable(nodeId: string, columnId: string, t: Messages) {
  const removed = removeColumnWithUndo(nodeId, columnId);
  if (!removed) return;
  const cards = Object.keys(removed.cards).length;
  toast.success(t.columnRemoved(removed.column.title), { description: cards > 0 ? t.columnRemovedNext(cards) : undefined, action: { label: t.undo, onClick: () => void removed.restore() } });
}

function removeCardUndoable(nodeId: string, cardId: string, t: Messages) {
  const removed = removeCardWithUndo(nodeId, cardId);
  if (!removed) return;
  toast.success(t.cardRemoved(removed.card.title), { action: { label: t.undo, onClick: () => void removed.restore() } });
}

/** The last row of the board's menu; greyed, with why, while a mission works the board: its Manager moves the cards. */
function DeleteBoardRow({ boardId, label, why, onSelect }: { boardId: string; label: string; why: string; onSelect: () => void }) {
  const worked = useNodes(() => missionRunsBoard(boardId));
  return (
    <GreyedItem variant="destructive" why={worked ? why : null} onSelect={onSelect}>
      {label}
    </GreyedItem>
  );
}

/** The board off the canvas with its wires, with the toast and Undo a board deleted by the Delete key has (`onNodesGone`). */
function deleteBoard(nodeId: string, t: Messages) {
  const workspaceId = nodesStore.getState().nodes[nodeId]?.workspaceId;
  if (!workspaceId || missionRunsBoard(nodeId)) return;
  releaseToCanvas();
  const removal = removeNodes(workspaceId, [nodeId]);
  if (removal) toast.success(t.boardRemoved(1), { action: { label: t.undo, onClick: () => void removal.restore() } });
}

/**
 * The node grows (or shrinks) to the right so every column shows; its height stays the user's. In a group, the frame
 * grows with it (`withBoardWidth`): a column added never cuts it off at the frame's edge. Not an undo step.
 */
function fitWidth(nodeId: string, columnCount: number) {
  const api = canvasStore.getState().api;
  const next = api ? withBoardWidth(api.getSceneElementsIncludingDeleted(), nodeId, kanbanWidth(columnCount)) : null;
  if (api && next) api.updateScene({ elements: next, ...keptActive(api.getAppState?.(), next), captureUpdate: CaptureUpdateAction.NEVER });
}

/** What a column and its cards ask of their board. */
interface BoardActs {
  renameStart: (columnId: string) => void;
  renameDone: (columnId: string, title: string | null) => void;
  removeColumn: (columnId: string) => void;
  fold: (columnId: string, folded: boolean) => void;
  newCard: (columnId: string) => void;
  openCard: (cardId: string) => void;
  moveCard: (cardId: string, columnId: string, index?: number) => void;
  stepCard: (cardId: string, step: CardStep) => void;
  cardDragStart: (e: DragEvent, card: KanbanCard) => void;
  cardDragEnd: () => void;
  dragOver: (e: DragEvent<HTMLElement>, columnId: string) => void;
  dragLeave: (e: DragEvent<HTMLElement>, columnId: string) => void;
  drop: (e: DragEvent<HTMLElement>, columnId: string) => void;
}

/** The same functions for the board's life, each doing what the last drawing's does: a column handed them is not drawn again for them. */
function lastingActs(latest: RefObject<BoardActs | null>): BoardActs {
  return {
    renameStart: (...args) => latest.current?.renameStart(...args),
    renameDone: (...args) => latest.current?.renameDone(...args),
    removeColumn: (...args) => latest.current?.removeColumn(...args),
    fold: (...args) => latest.current?.fold(...args),
    newCard: (...args) => latest.current?.newCard(...args),
    openCard: (...args) => latest.current?.openCard(...args),
    moveCard: (...args) => latest.current?.moveCard(...args),
    stepCard: (...args) => latest.current?.stepCard(...args),
    cardDragStart: (...args) => latest.current?.cardDragStart(...args),
    cardDragEnd: () => latest.current?.cardDragEnd(),
    dragOver: (...args) => latest.current?.dragOver(...args),
    dragLeave: (...args) => latest.current?.dragLeave(...args),
    drop: (...args) => latest.current?.drop(...args),
  };
}

/** A column as a card's "Move to" names it. */
type ColumnName = Pick<KanbanColumn, "id" | "title">;

const sameNames = (a: readonly ColumnName[], b: readonly ColumnName[]) => a.length === b.length && a.every((one, i) => one.id === b[i].id && one.title === b[i].title);

/** The columns' names, the same array while none was added, moved or renamed: a card that moves changes its columns, not these. */
function useColumnNames(columns: readonly KanbanColumn[]): readonly ColumnName[] {
  const last = useRef<readonly ColumnName[]>([]);
  if (!sameNames(last.current, columns)) last.current = columns.map(({ id, title }) => ({ id, title }));
  return last.current;
}

/** Nothing in a board is written by the canvas's zoom (nodes/chromeZoom.ts): without this each of its cards was styled anew at each step of one, as a chat's rows were (chat/ChatCard.tsx). */
const NO_ZOOM = { "--dp-zoom": 1 } as CSSProperties;

const NO_COLUMNS: readonly KanbanColumn[] = [];

/** Beside a chat, columns stand side by side only where two whole ones and more fit: under this (px) they read top to bottom. */
const SIDE_BY_SIDE = 620;

/** Whether the board's pane is too narrow for its columns side by side. Until it is measured, a pane is. */
function useStacked(root: RefObject<HTMLElement | null>, paned: boolean): boolean {
  const [stacked, setStacked] = useState(paned);
  useLayoutEffect(() => {
    const element = root.current;
    if (!paned || !element) return;
    const measure = () => setStacked(element.clientWidth < SIDE_BY_SIDE);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    return () => watch.disconnect();
  }, [root, paned]);
  return paned && stacked;
}

/** The columns folded or opened by hand, by board: kept while the app runs, as the pane is drawn anew at each chat and tab. */
const foldsOf = new Map<string, Readonly<Record<string, boolean>>>();

/**
 * A Kanban board on the canvas (issue #29): columns of cards, dragged between them or onto a terminal. `beside`: drawn
 * beside a chat in the Chat view (@/chat/side) instead, the same board on the same record, filling its pane; the cards
 * named there are its agent's, marked and brought into view. What is the canvas's alone (its width, its fold, the link
 * mode) is then left out. In a narrow pane its columns stand under one another, each foldable, the finished one folded at
 * first (`useStacked`). `head` takes the place of its title there: the picker of the chat's boards.
 */
export function KanbanNode({ nodeId, beside, head }: { nodeId: string; beside?: readonly string[]; head?: ReactNode }) {
  const t = useMessages(kanbanNodeMessages);
  const copyLinkLabel = useMessages(nodesMessages).link.copy;
  const record = useNodes((s) => s.nodes[nodeId]);
  // The board a go-ahead made comes in once (canvas/entranceSignal.ts).
  const entering = useEntrance(nodeId);
  const paned = beside !== undefined;
  const [editing, setEditing] = useState<Editing | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const [spot, setSpot] = useState<DropSpot | null>(null);
  const [linking, setLinking] = useState(false);
  const [syncing, setSyncing] = useState(false);
  // A card moved from the keyboard keeps it: it is focused again where it lands.
  const [landing, setLanding] = useState<(DropSpot & { cardId: string }) | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stacked = useStacked(rootRef, paned);
  const [folds, setFolds] = useState(() => foldsOf.get(nodeId) ?? {});
  // "Link an agent…" was picked: the link mode starts as the menu closes.
  const linkAfterMenu = useRef(false);
  // "Delete board" was picked: the board goes as its menu closes, as the menu goes with it.
  const deleteAfterMenu = useRef(false);

  const landedColumn = record?.kind === "kanban" && landing ? record.payload.columns.find((c) => c.id === landing.columnId) : undefined;
  const landed = landing !== null && landedColumn?.cardIds[landing.index] === landing.cardId;
  useEffect(() => {
    if (!landing || !landed) return;
    const column = [...(rootRef.current?.querySelectorAll<HTMLElement>("[data-column-id]") ?? [])].find((c) => c.dataset.columnId === landing.columnId);
    const card = [...(column?.querySelectorAll<HTMLElement>("[data-card-id]") ?? [])].find((c) => c.dataset.cardId === landing.cardId);
    // Into a folded column, where it does not show: the column's own button.
    (card?.querySelector<HTMLElement>("[data-card-open]") ?? column?.querySelector<HTMLElement>("[data-column-fold]"))?.focus();
    setLanding(null);
  }, [landing, landed]);

  // The wheel scrolls the board, not the canvas (Excalidraw listens below React's root).
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const listener = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) event.stopPropagation();
    };
    element.addEventListener("wheel", listener);
    return () => element.removeEventListener("wheel", listener);
  }, [record?.kind]);

  const api = useCanvas((s) => s.api);
  const columnCount = record?.kind === "kanban" ? record.payload.columns.length : null;
  useEffect(() => {
    if (api && columnCount !== null && !paned) fitWidth(nodeId, columnCount);
  }, [api, nodeId, columnCount, paned]);
  // Beside a chat, the board opens where its agent's card stands.
  const own = beside?.[0];
  useEffect(() => {
    if (!own) return;
    const card = [...(scroller.current?.querySelectorAll<HTMLElement>("[data-card-id]") ?? [])].find((c) => c.dataset.cardId === own);
    card?.scrollIntoView({ block: stacked ? "center" : "nearest", inline: "center" });
  }, [own, stacked]);
  // Where the agents on its cards stand, live.
  const agents = useBoardAgents(nodeId);
  // In a group, a folded group hides it with its members.
  const hidden = useInFoldedGroup(nodeId);
  const names = useColumnNames(record?.kind === "kanban" ? record.payload.columns : NO_COLUMNS);
  const latest = useRef<BoardActs | null>(null);
  const acts = useMemo(() => lastingActs(latest), []);

  if (record?.kind !== "kanban" || (hidden && !paned)) return null;
  const board = record.payload;

  const sync = async () => {
    setSyncing(true);
    try {
      await syncBoard(nodeId);
    } finally {
      setSyncing(false);
    }
  };

  // Finished work is folded until asked for, unless the chat's own card is in it.
  const finished = stacked ? namedDoneColumn(board) : undefined;
  const foldedOf = (column: KanbanColumn) => stacked && (folds[column.id] ?? (column.id === finished?.id && !column.cardIds.some((id) => beside?.includes(id))));
  const fold = (columnId: string, folded: boolean) => {
    const next = { ...folds, [columnId]: folded };
    foldsOf.set(nodeId, next);
    setFolds(next);
  };

  const newColumn = () => {
    commit(nodeId, (b) => addColumn(b, t.newColumn));
    const columns = currentBoard(nodeId)?.columns;
    if (columns?.length) setRenaming(columns[columns.length - 1].id);
  };

  const onCardDragStart = (e: DragEvent, card: KanbanCard) => {
    e.stopPropagation();
    e.dataTransfer.effectAllowed = "copyMove";
    e.dataTransfer.setData(KANBAN_CARD_MIME, JSON.stringify({ nodeId, cardId: card.id }));
    e.dataTransfer.setData("text/plain", cardText(card));
    startCardDrag(nodeId, card.id);
    setDragged(card.id);
  };

  // Every drag ends here, dropped, moved or cancelled: only a drop on a terminal sends the card.
  const onCardDragEnd = () => {
    setDragged(null);
    setSpot(null);
    endCardDrag();
  };

  /** The index among the column's cards, the dragged one left out, above which the pointer is. */
  const spotIn = (e: DragEvent<HTMLElement>, columnId: string): DropSpot => {
    // Folded, its cards do not show: at its end.
    const column = board.columns.find((c) => c.id === columnId);
    if (column && foldedOf(column)) return { columnId, index: column.cardIds.filter((id) => id !== dragged).length };
    const cards = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-card-id]")].filter((el) => el.dataset.cardId !== dragged);
    const index = cards.filter((el) => {
      const rect = el.getBoundingClientRect();
      return rect.top + rect.height / 2 < e.clientY;
    }).length;
    return { columnId, index };
  };

  const onColumnDragOver = (e: DragEvent<HTMLElement>, columnId: string) => {
    if (!dragged || !e.dataTransfer.types.includes(KANBAN_CARD_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const next = spotIn(e, columnId);
    if (next.columnId !== spot?.columnId || next.index !== spot.index) setSpot(next);
  };

  const onColumnDrop = (e: DragEvent<HTMLElement>, columnId: string) => {
    if (!dragged) return;
    e.preventDefault();
    const { index } = spotIn(e, columnId);
    const cardId = dragged;
    // A linked card's issue follows on GitHub; the card moves locally either way.
    void moveCardWithGithub(nodeId, cardId, columnId, index);
    setSpot(null);
  };

  /** A move from the card's menu or its keys (no index: the column's end): it keeps the keyboard and says where it went. */
  const moveCardTo = (cardId: string, columnId: string, index?: number) => {
    const column = currentBoard(nodeId)?.columns.find((c) => c.id === columnId);
    if (!column) return;
    const others = column.cardIds.filter((id) => id !== cardId).length;
    const at = index === undefined ? others : Math.max(0, Math.min(index, others));
    setLanding({ cardId, columnId, index: at });
    setAnnouncement(t.card.moved(column.title, at + 1, others + 1));
    void moveCardWithGithub(nodeId, cardId, columnId, at);
  };

  const stepCard = (cardId: string, step: CardStep) => {
    const columns = currentBoard(nodeId)?.columns ?? [];
    const from = columns.findIndex((c) => c.cardIds.includes(cardId));
    if (from < 0) return;
    const index = columns[from].cardIds.indexOf(cardId);
    if (step === "left" && from > 0) moveCardTo(cardId, columns[from - 1].id);
    if (step === "right" && from < columns.length - 1) moveCardTo(cardId, columns[from + 1].id);
    if (step === "up" && index > 0) moveCardTo(cardId, columns[from].id, index - 1);
    if (step === "down" && index < columns[from].cardIds.length - 1) moveCardTo(cardId, columns[from].id, index + 1);
  };

  latest.current = {
    renameStart: setRenaming,
    renameDone: (columnId, title) => {
      if (title !== null && title.trim()) commit(nodeId, (b) => renameColumn(b, columnId, title.trim()));
      setRenaming(null);
    },
    removeColumn: (columnId) => removeColumnUndoable(nodeId, columnId, t),
    fold,
    newCard: (columnId) => {
      // The new card shows where it lands.
      if (stacked) fold(columnId, false);
      setEditing({ mode: "new", columnId });
    },
    openCard: (cardId) => setEditing({ mode: "edit", cardId }),
    moveCard: moveCardTo,
    stepCard,
    cardDragStart: onCardDragStart,
    cardDragEnd: onCardDragEnd,
    dragOver: onColumnDragOver,
    dragLeave: (e, columnId) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSpot((s) => (s?.columnId === columnId ? null : s));
    },
    drop: onColumnDrop,
  };
  // A card's due word is about today: past midnight each is drawn again.
  const today = new Date().toDateString();

  const editedCard = editing?.mode === "edit" ? board.cards[editing.cardId] : undefined;
  const editedColumn = editing?.mode === "new" ? board.columns.find((c) => c.id === editing.columnId) : undefined;

  return (
    <div
      ref={rootRef}
      data-kanban={nodeId}
      className={cn("flex h-full flex-col overflow-hidden text-dp-text", !paned && "rounded-xl border border-dp-line bg-dp-surface", !paned && entering !== null && "dp-enter")}
      style={!paned && entering !== null ? { ...NO_ZOOM, animationDelay: `${entering}ms` } : NO_ZOOM}
    >
      {/* Mounted from the start: a live region that appears with its text is not announced. */}
      <span role="status" className="sr-only">
        {announcement}
      </span>
      {/* The header, the column heads and the two ways to add are live before the board is the active node
          (canvas/liveControls.ts). Never the card lists: the rule would give the pointer to a card's button, and break its drag. */}
      <header role="presentation" data-node-chrome="" className="flex h-9 shrink-0 items-center gap-2 border-b border-dp-line px-3">
        <KanbanSquare className="size-4 shrink-0 text-dp-text-2" />
        {/* An agent's board (open_board) carries its name; the user's own is "Kanban". */}
        {head ?? <span className="truncate text-(length:--text-ui) font-medium text-dp-text">{board.title || t.title}</span>}
        {board.github && (
          <span className="truncate font-mono text-xs text-dp-text-2" title={t.github.linkedTo(board.github.repo)}>
            {board.github.repo}
          </span>
        )}
        <span className="ml-auto shrink-0 text-xs text-dp-text-2">
          <Figures text={t.cardCount(Object.keys(board.cards).length)} />
        </span>
        {board.github && (
          <Button size="sm" variant="ghost" className="gap-1 px-2 text-xs font-normal" disabled={syncing} onClick={() => void sync()}>
            {/* Turns while the sync is under way: it is live. */}
            <RefreshCw className={cn("size-3.5", syncing && "motion-safe:animate-spin")} />
            {syncing ? t.github.syncing : t.github.sync}
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            {/* Where the keyboard goes back when the link mode, started from this menu, ends (agents/LinkMode.tsx). */}
            <IconButton label={t.github.boardMenu} data-board-menu={paned ? undefined : nodeId}>
              <MoreHorizontal />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="w-56"
            // The mode starts once the menu has closed: while it is open it holds the keyboard, and the mode's list could
            // not take it. The menu then hands nothing back to its button: the list has the keyboard.
            onCloseAutoFocus={(e) => {
              if (deleteAfterMenu.current) {
                deleteAfterMenu.current = false;
                e.preventDefault();
                deleteBoard(nodeId, t);
                return;
              }
              if (!linkAfterMenu.current) return;
              linkAfterMenu.current = false;
              e.preventDefault();
              uiStore.getState().setLinking(nodeId);
            }}
          >
            {/* The link mode (agents/LinkMode.tsx), started from the board: a click on an agent or a Fleet wires it here. */}
            {!paned && (
              <>
                <DropdownMenuItem onSelect={() => (linkAfterMenu.current = true)}>{t.linkAgent}</DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem onSelect={() => setLinking(true)}>{board.github ? t.github.editLink : t.github.link}</DropdownMenuItem>
            {board.github && (
              <>
                <DropdownMenuItem disabled={syncing} onSelect={() => void sync()}>
                  {t.github.sync}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => linkBoard(nodeId, null)}>
                  {t.github.unlink}
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={newColumn}>{t.addColumn}</DropdownMenuItem>
            {/* Its dummyplane:// address, which an agent reads with read_node. */}
            <DropdownMenuItem onSelect={() => void copyNodeLink("kanban", nodeId)}>{copyLinkLabel}</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DeleteBoardRow boardId={nodeId} label={t.deleteBoard} why={t.deleteBoardRefused} onSelect={() => (deleteAfterMenu.current = true)} />
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <div ref={scroller} data-stacked={stacked || undefined} className={cn("flex min-h-0 flex-1 outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset", !paned && "rounded-b-[11px]", stacked ? "flex-col gap-2 overflow-x-hidden overflow-y-auto px-2 pt-1 pb-2" : "gap-3 overflow-x-auto overflow-y-hidden p-3")}>
        {board.columns.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-xs text-dp-text-2">
            <p>{t.empty}</p>
            <div data-node-chrome="" className="contents">
              <AccentButton size="sm" onClick={newColumn}>
                <Plus />
                {t.addColumn}
              </AccentButton>
            </div>
          </div>
        ) : (
          <>
            {board.columns.map((column) => (
              <ColumnView
                key={column.id}
                t={t}
                boardId={nodeId}
                column={column}
                cards={column.cardIds.map((id) => board.cards[id]).filter((c): c is KanbanCard => !!c)}
                renaming={renaming === column.id}
                names={names}
                agents={agents}
                own={beside}
                dragged={dragged}
                spot={spot?.columnId === column.id ? spot.index : null}
                today={today}
                acts={acts}
                paned={paned}
                stacked={stacked}
                folded={foldedOf(column)}
              />
            ))}
            {/* Where the next column goes: a dashed outline of one. */}
            <div data-node-chrome="" className="contents">
              <Button
                type="button"
                variant="outline"
                size="lg"
                onClick={newColumn}
                className={cn("justify-start gap-2 rounded-lg border-dashed bg-transparent px-3 text-(length:--text-ui) font-normal text-dp-text-2 hover:text-dp-text", stacked ? "mt-1 w-full shrink-0" : "w-56")}
              >
                <Plus className="size-4" />
                {t.addColumn}
              </Button>
            </div>
          </>
        )}
      </div>
      <CardDialog
        key={editing ? (editing.mode === "new" ? `new-${editing.columnId}` : editing.cardId) : "closed"}
        t={t}
        open={editing !== null && (editedCard !== undefined || editedColumn !== undefined)}
        title={editedCard ? t.editCard : t.addCardTo(editedColumn?.title ?? "")}
        initial={editedCard}
        onCreateIssue={editedCard && !editedCard.github && board.github ? () => createIssueForCard(nodeId, editedCard.id) : undefined}
        onClose={() => setEditing(null)}
        onSave={(draft) => {
          if (editing?.mode === "new") commit(nodeId, (b) => addCard(b, editing.columnId, draft));
          else if (editing?.mode === "edit") commit(nodeId, (b) => updateCard(b, editing.cardId, draft));
          setEditing(null);
        }}
        onDelete={
          editedCard
            ? () => {
                removeCardUndoable(nodeId, editedCard.id, t);
                setEditing(null);
              }
            : undefined
        }
      />
      {linking && (
        <LinkDialog
          nodeId={nodeId}
          t={t}
          initial={board.github}
          onClose={() => setLinking(false)}
          onLink={(link) => {
            linkBoard(nodeId, link);
            setLinking(false);
            void sync();
          }}
        />
      )}
    </div>
  );
}

const REPO = /^[\w.-]+\/[\w.-]+$/;

/** "Link to GitHub": the repository, detected from the project's origin, and optionally a Project (v2). */
function LinkDialog({
  nodeId,
  t,
  initial,
  onClose,
  onLink,
}: {
  nodeId: string;
  t: Messages;
  initial?: KanbanBoardLink;
  onClose: () => void;
  onLink: (link: KanbanBoardLink) => void;
}) {
  const [repo, setRepo] = useState(initial?.repo ?? "");
  const [project, setProject] = useState(initial?.project ? `${initial.project.owner}/${initial.project.number}` : "");
  const [detecting, setDetecting] = useState(!initial);
  const [notDetected, setNotDetected] = useState(false);
  // A field's error shows once the user leaves it wrong, or tries to link: not at the first keystroke.
  const [checked, setChecked] = useState({ repo: false, project: false });
  const repoField = useRef<HTMLInputElement>(null);
  const projectField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initial) return;
    let live = true;
    void detectRepo(nodeId)
      .catch(() => null)
      .then((found) => {
        if (!live) return;
        setDetecting(false);
        if (found) setRepo((typed) => typed || found);
        else setNotDetected(true);
      });
    return () => {
      live = false;
    };
  }, [initial, nodeId]);

  const repoValid = REPO.test(repo.trim());
  const parsedProject = project.trim() ? parseProject(project) : undefined;
  const projectValid = parsedProject !== null;
  const repoError = checked.repo && !repoValid;
  const projectError = checked.project && !projectValid;
  const hintNotDetected = notDetected && !repo.trim();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!repoValid || !projectValid) {
      setChecked({ repo: true, project: true });
      (repoValid ? projectField : repoField).current?.focus();
      return;
    }
    const link: KanbanBoardLink = { repo: repo.trim() };
    if (parsedProject) link.project = parsedProject;
    onLink(link);
  };

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent showCloseButton={false} className="sm:max-w-md">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{t.github.linkTitle}</DialogTitle>
          </DialogHeader>
          <p className="text-(length:--text-ui) leading-5 text-dp-text-2">{t.github.linkHint}</p>
          <div className="grid gap-1.5">
            <Label htmlFor="kanban-github-repo">{t.github.repo}</Label>
            <Input
              ref={repoField}
              id="kanban-github-repo"
              autoFocus
              value={repo}
              placeholder={detecting ? t.github.detecting : t.github.repoPlaceholder}
              onChange={(e) => {
                setRepo(e.target.value);
                // Right again, the error goes at once; wrong again, it waits for the next blur.
                if (REPO.test(e.target.value.trim())) setChecked((c) => ({ ...c, repo: false }));
              }}
              // Left empty, it waits for a submit to say so.
              onBlur={() => setChecked((c) => ({ ...c, repo: !repoValid && (c.repo || repo.trim() !== "") }))}
              aria-invalid={repoError || undefined}
              aria-describedby={repoError ? "kanban-github-repo-error" : hintNotDetected ? "kanban-github-repo-hint" : undefined}
            />
            {repoError && (
              <p id="kanban-github-repo-error" className="text-(length:--text-ui) leading-5 text-dp-danger">
                {t.github.repoInvalid}
              </p>
            )}
            {hintNotDetected && (
              <p id="kanban-github-repo-hint" className="text-(length:--text-ui) leading-5 text-dp-text-2">
                {t.github.notDetected}
              </p>
            )}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="kanban-github-project">{t.github.project}</Label>
            <Input
              ref={projectField}
              id="kanban-github-project"
              value={project}
              placeholder={t.github.projectPlaceholder}
              onChange={(e) => {
                setProject(e.target.value);
                if (!e.target.value.trim() || parseProject(e.target.value) !== null) setChecked((c) => ({ ...c, project: false }));
              }}
              onBlur={() => setChecked((c) => ({ ...c, project: !projectValid }))}
              aria-invalid={projectError || undefined}
              aria-describedby={projectError ? "kanban-github-project-error" : undefined}
            />
            {projectError && (
              <p id="kanban-github-project-error" className="text-(length:--text-ui) leading-5 text-dp-danger">
                {t.github.projectInvalid}
              </p>
            )}
          </div>
          <DialogFooter>
            <QuietButton onClick={onClose}>{t.cancel}</QuietButton>
            {/* Enabled: a submit says what is wrong and focuses that field, where a greyed button would not. */}
            <AccentButton type="submit" size="lg">
              {t.github.confirm}
            </AccentButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface ColumnViewProps {
  t: Messages;
  boardId: string;
  column: KanbanColumn;
  cards: KanbanCard[];
  renaming: boolean;
  /** Every column of the board, for a card's "Move to". */
  names: readonly ColumnName[];
  agents: BoardAgents;
  /** The cards of the chat the board stands beside. */
  own?: readonly string[];
  dragged: string | null;
  spot: number | null;
  today: string;
  acts: BoardActs;
  /** Beside a chat; there, under one another, and whether this one shows its title alone. */
  paned: boolean;
  stacked: boolean;
  folded: boolean;
}

/** Whether a column has nothing new to draw: its own cards, what is said of their agents, and which of them are its chat's, whatever changed in the others. */
function sameColumn(before: ColumnViewProps, now: ColumnViewProps): boolean {
  const { cards, agents, own, ...rest } = now;
  if ((Object.keys(rest) as (keyof typeof rest)[]).some((key) => before[key] !== now[key])) return false;
  return (
    cards.length === before.cards.length &&
    cards.every(
      (card, i) =>
        card === before.cards[i] &&
        agents.carriers[card.id] === before.agents.carriers[card.id] &&
        agents.holders[card.id] === before.agents.holders[card.id] &&
        (own?.includes(card.id) ?? false) === (before.own?.includes(card.id) ?? false),
    )
  );
}

/** Memoized: a board of 66 cards was drawn whole each time one card moved or one agent's state changed. */
const ColumnView = memo(function ColumnView(props: ColumnViewProps) {
  const { t, column, cards, dragged, spot, acts, stacked, folded } = props;
  const shown = cards.filter((c) => c.id !== dragged);
  // The line stands in the gap that is there, its own height and a gap taken back: no card moves for it. At the two
  // ends it stands in the list's 2px of padding, past which the list cuts.
  const indicator = (at: "first" | "between" | "last") => (
    <div
      data-drop-line={at}
      className={cn("h-0.5 shrink-0 rounded-full bg-dp-accent", at === "first" ? "-mt-0.5 -mb-2" : at === "between" ? "-my-[5px]" : cards.length ? "-mt-2 -mb-0.5" : "-mb-0.5")}
    />
  );
  return (
    // The column a card would land in is tinted, with no fade: it follows the pointer.
    <section
      data-column-id={column.id}
      data-drop-target={spot !== null || undefined}
      aria-label={column.title}
      className={cn("flex shrink-0 flex-col rounded-lg data-drop-target:bg-dp-hover", stacked ? "w-full" : "w-60 bg-dp-surface")}
      onDragOver={(e) => acts.dragOver(e, column.id)}
      onDragLeave={(e) => acts.dragLeave(e, column.id)}
      onDrop={(e) => acts.drop(e, column.id)}
    >
      <div data-node-chrome="" className={cn("flex h-9 shrink-0 items-center", stacked ? "gap-0.5" : "gap-2 px-3")}>
        {props.renaming ? (
          <TitleInput initial={column.title} onDone={(title) => acts.renameDone(column.id, title)} />
        ) : stacked ? (
          <h3 className="min-w-0 flex-1">
            <button
              type="button"
              data-column-fold
              aria-expanded={!folded}
              aria-label={folded ? t.unfold(column.title) : t.fold(column.title)}
              onClick={() => acts.fold(column.id, !folded)}
              className="flex h-8 w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 text-left text-(length:--text-ui) font-medium text-dp-text outline-none hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset"
            >
              <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 text-dp-text-2 transition-transform duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-none", !folded && "rotate-90")} />
              <span className="truncate">{column.title}</span>
              <span data-testid="column-count" className="font-mono text-xs font-normal text-dp-text-2 tabular-nums">
                {cards.length}
              </span>
            </button>
          </h3>
        ) : (
          <Hint label={t.doubleClickRename} side="bottom">
            <h3 className="truncate text-(length:--text-ui) font-medium text-dp-text" onDoubleClick={() => acts.renameStart(column.id)}>
              {column.title}
            </h3>
          </Hint>
        )}
        {/* A count is quiet text, not a pill. */}
        {!stacked && (
          <span data-testid="column-count" className="font-mono text-xs text-dp-text-2 tabular-nums">
            {cards.length}
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center">
          {stacked && (
            <IconButton label={t.addCardTo(column.title)} data-new-card onClick={() => acts.newCard(column.id)}>
              <Plus />
            </IconButton>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label={t.columnMenu(column.title)}>
                <MoreHorizontal />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onSelect={() => acts.renameStart(column.id)}>{t.rename}</DropdownMenuItem>
              <PlanMenu boardId={props.boardId} columnId={column.id} />
              <DropdownMenuItem variant="destructive" onSelect={() => acts.removeColumn(column.id)}>
                {t.removeColumn}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </div>
      {/* As tall as its cards and no taller than the column: past it, it scrolls (under one another, the board does). Its 2px above and below keep a card's focus ring whole. */}
      <div hidden={folded} className={cn("flex min-h-0 flex-col gap-2 py-0.5", folded && "hidden", stacked ? "px-0.5" : "overflow-y-auto px-2")}>
        {!folded && cards.map((card, place) => {
          const index = shown.indexOf(card);
          return (
            <div key={card.id} className="contents">
              {spot !== null && index === spot && indicator(place === 0 ? "first" : "between")}
              <CardView
                t={t}
                boardId={props.boardId}
                card={card}
                columnId={column.id}
                columns={props.names}
                carrier={props.agents.carriers[card.id]}
                holder={props.agents.holders[card.id]}
                own={props.own?.includes(card.id) ?? false}
                first={place === 0}
                last={place === cards.length - 1}
                dragging={card.id === dragged}
                today={props.today}
                acts={acts}
                paned={props.paned}
              />
            </div>
          );
        })}
        {spot !== null && spot >= shown.length && indicator("last")}
      </div>
      {/* The column's one way to add a card, under the last one, where the new card lands: outside the scroll, so it
          stays in view however many cards there are. An empty column draws it as a dashed well, like "Add a column". */}
      {!stacked && <div data-node-chrome="" className="shrink-0 px-2 pt-1.5 pb-2">
        <Button
          type="button"
          variant={cards.length === 0 ? "outline" : "ghost"}
          data-new-card
          onClick={() => acts.newCard(column.id)}
          className={cn(
            "w-full justify-start gap-2 px-2 text-xs font-normal text-dp-text-2 hover:text-dp-text active:scale-100",
            cards.length === 0 && "border-dashed bg-transparent",
          )}
        >
          <Plus className="size-4" />
          {t.newCard}
        </Button>
      </div>}
    </section>
  );
}, sameColumn);

/** The keys a card's button answers, besides Enter and Space that open it. */
const CARD_KEYS = "Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown";

interface CardViewProps {
  t: Messages;
  boardId: string;
  card: KanbanCard;
  columnId: string;
  columns: readonly ColumnName[];
  /** The agent on it and where it stands, or who holds it. */
  carrier?: CarrierView;
  holder?: HolderView;
  /** It is the card of the chat the board stands beside. */
  own: boolean;
  first: boolean;
  last: boolean;
  dragging: boolean;
  /** The day its due word was written for. */
  today: string;
  acts: BoardActs;
  /** Beside a chat: its menu shows at rest, and its columns are in it at once. */
  paned: boolean;
}

/** Memoized: only what changed in a column is drawn again, not the cards beside it. */
const CardView = memo(function CardView({ t, boardId, card, columnId, columns, carrier, holder, own, first, last, dragging, acts, paned }: CardViewProps) {
  const onOpen = () => acts.openCard(card.id);
  const onStep = (step: CardStep) => acts.stepCard(card.id, step);
  const due = card.due === undefined ? undefined : dueState(card.due);
  const overdue = due === "overdue";
  const button = useRef<HTMLButtonElement>(null);
  // Its keys stop at the button (useNativeKeyDown): Excalidraw would nudge the node on an arrow, delete it on Backspace.
  useNativeKeyDown(button, (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onOpen();
      return;
    }
    const step = STEP_KEYS[e.key];
    if (!step || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    // Alt+Left is the webview's Back as well.
    e.preventDefault();
    onStep(step);
  });
  return (
    // The pointer opens and drags the whole card; the keyboard reaches its button, whose focus rings the card.
    <div
      data-card-id={card.id}
      data-own-card={own || undefined}
      draggable
      onDragStart={(e) => acts.cardDragStart(e, card)}
      onDragEnd={acts.cardDragEnd}
      onClick={onOpen}
      className={cn(
        "group/card relative shrink-0 cursor-grab overflow-hidden active:cursor-grabbing rounded-md border border-dp-line bg-dp-card px-3 py-2 text-left text-dp-text transition-[border-color,opacity] duration-(--dp-dur-fast) ease-(--dp-ease-out) hover:border-dp-text-3 has-[[data-card-open]:focus-visible]:ring-2 has-[[data-card-open]:focus-visible]:ring-dp-accent/70",
        own && "border-dp-accent bg-dp-accent-soft",
        dragging && "opacity-40",
      )}
    >
      {own && <p className="mb-0.5 pr-6 text-xs text-dp-text-2">{t.card.own}</p>}
      <button
        ref={button}
        type="button"
        data-card-open
        aria-keyshortcuts={CARD_KEYS}
        // Under the pointer it is the card: a drag still starts on the card, a click still opens it.
        className="pointer-events-none block w-full pr-6 text-left text-(length:--text-ui) leading-snug font-medium break-words text-dp-text focus-visible:outline-none"
      >
        {/* Three lines at most: a pasted paragraph does not make the card a column. The dialog shows it whole. */}
        <span className="line-clamp-3">{card.title}</span>
      </button>
      <CardMenu
        t={t}
        boardId={boardId}
        cardId={card.id}
        issueUrl={card.github?.url}
        columnId={columnId}
        columns={columns}
        first={first}
        last={last}
        focusCard={() => button.current?.focus()}
        onMove={(to) => acts.moveCard(card.id, to)}
        onStep={onStep}
        paned={paned}
      />
      {/* The card's words first, title then notes; its facts close it. */}
      {card.notes.trim() && <p className="mt-1 line-clamp-2 text-(length:--text-ui) leading-5 break-words text-dp-text-2">{card.notes}</p>}
      {(card.priority !== "none" || card.due || card.github || card.agent || holder || card.role || card.facts) && (
        <div data-card-meta className="mt-2 flex flex-wrap gap-1">
          {/* A typed task's role, as a hairline tag; its phase and preset are its hint. A task with only those is tagged by them. */}
          {(card.role || card.facts) && (
            <Tag hint={card.role ? card.facts : undefined} data-role-tag className={cn(CHIP, "max-w-full border border-dp-line text-dp-text-2")}>
              <span className="truncate">{card.role ?? card.facts}</span>
            </Tag>
          )}
          {/* The priority, as the dialog shows it: its bars and its word, no coloured stripe down the card. High is a step up in ink. */}
          {card.priority !== "none" && (
            <span data-priority={card.priority} className={cn(CHIP, "bg-dp-surface", card.priority === "high" ? "font-medium text-dp-text" : "text-dp-text-2")}>
              <PriorityMark priority={card.priority} />
              {t.priorities[card.priority]}
            </span>
          )}
          {/* A warning's words stay in the text ink (danger at 12px misses 4.5:1 on its tint); its icon carries the danger. */}
          {card.due && (
            <Tag
              hint={overdue ? t.overdue : undefined}
              data-overdue={overdue || undefined}
              data-due={due}
              className={cn(CHIP, overdue ? "bg-dp-danger/15 text-dp-text" : due === "today" ? "bg-dp-surface text-dp-text" : "bg-dp-surface text-dp-text-2")}
            >
              <Calendar className={cn("size-3", overdue && "text-dp-danger")} />
              {/* The hint is the pointer's: the word reaches a screen reader too. */}
              {overdue && <span className="sr-only">{t.overdue}:</span>}
              {dueLabel(card.due, t)}
            </Tag>
          )}
          {/* A tag, not a small button inside the card's own target: the card's menu opens the issue. */}
          {card.github && (
            <Tag
              hint={t.githubIssue(card.github.repo, card.github.number)}
              data-issue={card.github.number}
              className={cn(CHIP, "bg-dp-surface font-mono", card.github.state === "closed" ? "text-dp-text" : "text-dp-text-2")}
            >
              <CircleDot className="size-3" />#{card.github.number}
            </Tag>
          )}
          {(card.agent || holder) && <AgentChip card={card} carrier={carrier} holder={holder} />}
        </div>
      )}
    </div>
  );
});

/**
 * A card's "⋯": what a drag does, without one (WCAG 2.5.7). It moves the card to another column or a place
 * up or down, or sends it to a terminal of the canvas, as a drop on that terminal does.
 */
function CardMenu({
  t,
  boardId,
  cardId,
  issueUrl,
  columnId,
  columns,
  first,
  last,
  focusCard,
  onMove,
  onStep,
  paned,
}: {
  t: Messages;
  boardId: string;
  cardId: string;
  /** A linked card's issue, opened from here rather than from a small target inside the card's own. */
  issueUrl?: string;
  columnId: string;
  columns: readonly ColumnName[];
  first: boolean;
  last: boolean;
  focusCard: () => void;
  onMove: (columnId: string) => void;
  onStep: (step: CardStep) => void;
  paned: boolean;
}) {
  // After a move the keyboard goes back to the card, not to this button: the board focuses it where it lands.
  const moved = useRef(false);
  const move = (run: () => void) => () => {
    moved.current = true;
    run();
  };
  const here = columns.findIndex((c) => c.id === columnId);
  const keyOf = (index: number) => (index === here - 1 ? "Alt+←" : index === here + 1 ? "Alt+→" : null);
  const others = columns.map((column, index) =>
    column.id === columnId ? null : (
      <DropdownMenuItem key={column.id} data-move-to={column.id} onSelect={move(() => onMove(column.id))}>
        <span className="min-w-0 truncate">{column.title}</span>
        {keyOf(index) && <DropdownMenuShortcut>{keyOf(index)}</DropdownMenuShortcut>}
      </DropdownMenuItem>
    ),
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          label={t.card.menu}
          onClick={(e) => e.stopPropagation()}
          // Shown with the pointer on the card or the keyboard in it, at once.
          className={cn("absolute top-1.5 right-1.5 size-6", !paned && "opacity-0 group-hover/card:opacity-100 group-focus-within/card:opacity-100 aria-expanded:opacity-100")}
        >
          <MoreHorizontal />
        </IconButton>
      </DropdownMenuTrigger>
      {/* Portalled, but its clicks still bubble through React to the card, which would open its dialog. */}
      <DropdownMenuContent
        align="end"
        className="w-48"
        onClick={(e) => e.stopPropagation()}
        onCloseAutoFocus={(e) => {
          if (!moved.current) return;
          moved.current = false;
          e.preventDefault();
          focusCard();
        }}
      >
        {paned && columns.length > 1 ? (
          // In a narrow pane no other column may be in sight to drag to: a move is two presses.
          <>
            <DropdownMenuLabel>{t.card.moveTo}</DropdownMenuLabel>
            {others}
            <DropdownMenuSeparator />
          </>
        ) : (
          <DropdownMenuSub>
            <GreyedHint label={columns.length < 2 ? t.card.noOtherColumn : null} side="right">
              <DropdownMenuSubTrigger disabled={columns.length < 2} className={cn(columns.length < 2 && "text-dp-text-3 data-disabled:opacity-100")}>
                {t.card.moveTo}
              </DropdownMenuSubTrigger>
            </GreyedHint>
            <DropdownMenuSubContent className="w-48">{others}</DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        <GreyedItem why={first ? t.card.alreadyFirst : null} onSelect={move(() => onStep("up"))}>
          {t.card.moveUp}
          <DropdownMenuShortcut>Alt+↑</DropdownMenuShortcut>
        </GreyedItem>
        <GreyedItem why={last ? t.card.alreadyLast : null} onSelect={move(() => onStep("down"))}>
          {t.card.moveDown}
          <DropdownMenuShortcut>Alt+↓</DropdownMenuShortcut>
        </GreyedItem>
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>{t.card.sendTo}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-72 w-56 overflow-y-auto">
            <SendToItems t={t} boardId={boardId} cardId={cardId} />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {issueUrl && <DropdownMenuItem onSelect={() => void openUrl(issueUrl).catch(() => undefined)}>{t.card.openIssue}</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The canvas's terminals, read when the submenu opens: sending types the card into one, as a drop on it does. */
function SendToItems({ t, boardId, cardId }: { t: Messages; boardId: string; cardId: string }) {
  const terminals = sceneTerminals();
  if (terminals.length === 0) return <DropdownMenuItem disabled>{t.card.noTerminal}</DropdownMenuItem>;
  return terminals.map((terminal) => (
    <DropdownMenuItem key={terminal.id} onSelect={() => void sendCardToTerminal(boardId, cardId, terminal.id)}>
      <span className="min-w-0 truncate">{terminal.name}</span>
    </DropdownMenuItem>
  ));
}

/** "28 Oct": the date of a YYYY-MM-DD, with its year when it is not this one ("28 Oct 2027"). */
function formatDue(due: string, now: Date = new Date()): string {
  const [y, m, d] = due.split("-").map(Number);
  if (!y || !m || !d) return due;
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: y === now.getFullYear() ? undefined : "numeric" }).format(new Date(y, m - 1, d));
}

/** What a card's due chip says: "Today" and "Tomorrow" in words, as the dialog offers them, any other day as its date. */
function dueLabel(due: string, t: Messages): string {
  if (due === dueOf("today")) return t.dueToday;
  if (due === dueOf("tomorrow")) return t.dueTomorrow;
  return formatDue(due);
}

/** A column title being edited: Enter or a click elsewhere keeps it, Escape cancels. */
function TitleInput({ initial, onDone }: { initial: string; onDone: (title: string | null) => void }) {
  const [draft, setDraft] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);
  useNativeKeyDown(input, (e) => {
    if (e.key === "Enter") input.current?.blur();
    if (e.key === "Escape") {
      cancelled.current = true;
      onDone(null);
    }
  });
  useEffect(() => input.current?.select(), []);
  return (
    <Input
      ref={input}
      autoFocus
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (!cancelled.current) onDone(draft);
      }}
      className="h-7 min-w-0 flex-1 border-transparent bg-dp-card px-1 text-(length:--text-ui) font-medium md:text-(length:--text-ui)"
    />
  );
}

const DUE_PRESETS: readonly DuePreset[] = ["today", "tomorrow", "nextWeek"];
/** The due choice "None" in the toggle group, beside the presets. */
const NO_DUE = "none";

function CardDialog({
  t,
  open,
  title,
  initial,
  onClose,
  onSave,
  onDelete,
  onCreateIssue,
}: {
  t: Messages;
  open: boolean;
  title: string;
  initial?: KanbanCard;
  /** For a saved card not linked yet, on a linked board. */
  onCreateIssue?: () => Promise<boolean>;
  onClose: () => void;
  onSave: (draft: CardDraft) => void;
  onDelete?: () => void;
}) {
  const [name, setName] = useState(initial?.title ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [due, setDue] = useState<string | undefined>(initial?.due);
  const [priority, setPriority] = useState<KanbanPriority>(initial?.priority ?? "none");
  const [creating, setCreating] = useState(false);
  // Save found the title empty: said under the field until something is typed in it.
  const [missing, setMissing] = useState(false);
  const titleField = useRef<HTMLInputElement>(null);
  const b = useMessages(kanbanBoardMessages);
  const presetLabel: Record<DuePreset, string> = { today: t.dueToday, tomorrow: t.dueTomorrow, nextWeek: t.dueNextWeek };
  const presets = DUE_PRESETS.map((preset) => ({ preset, date: dueOf(preset) }));
  const custom = due !== undefined && !presets.some((p) => p.date === due);
  const dirty = name !== (initial?.title ?? "") || notes !== (initial?.notes ?? "") || due !== initial?.due || priority !== (initial?.priority ?? "none");

  /** The one way to save, whatever asked for it: without a title it says so and takes the keyboard there. */
  const save = (): boolean => {
    if (!name.trim()) {
      setMissing(true);
      titleField.current?.focus();
      return false;
    }
    onSave({ title: name.trim(), notes, due, priority });
    return true;
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save();
  };

  // Enter adds a line in the notes: Ctrl+Enter (Cmd on a Mac) saves from any field. Not the Enter that ends an IME composition.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    save();
  };

  // "None" and the presets are one choice; a date typed in the field is the choice of none of them.
  const dueChoice = due === undefined ? NO_DUE : (presets.find((p) => p.date === due)?.preset ?? "");
  // What the card carries besides its fields, read-only here: its issue, and the agent on it.
  const context = [
    initial?.github && t.githubIssue(initial.github.repo, initial.github.number),
    initial?.agent && (initial.agentStatus ? t.agentAlert[initial.agentStatus](initial.agent) : t.agentChip(initial.agent)),
  ].filter(Boolean);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="sm:max-w-md"
        // A click beside the dialog closes it, unless something was typed: a stray click must not cost the notes.
        // Cancel and Escape still discard, on purpose.
        onInteractOutside={(e) => {
          if (dirty) e.preventDefault();
        }}
        {...(context.length === 0 ? { "aria-describedby": undefined } : {})}
      >
        <form onSubmit={submit} onKeyDown={onKeyDown} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {context.length > 0 && <DialogDescription>{context.join(" · ")}</DialogDescription>}
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="kanban-card-title">{t.cardTitle}</Label>
            <Input
              ref={titleField}
              id="kanban-card-title"
              autoFocus
              value={name}
              placeholder={t.cardTitlePlaceholder}
              onChange={(e) => {
                setName(e.target.value);
                if (e.target.value.trim()) setMissing(false);
              }}
              aria-required
              aria-invalid={missing || undefined}
              aria-describedby={missing ? "kanban-card-title-error" : undefined}
            />
            {missing && (
              <p id="kanban-card-title-error" className="text-(length:--text-ui) leading-5 text-dp-danger">
                {b.titleRequired}
              </p>
            )}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="kanban-card-notes">{t.notes}</Label>
            {/* Four lines to start with, then it grows with the notes; the user may still resize it. */}
            <Textarea
              id="kanban-card-notes"
              value={notes}
              placeholder={t.notesPlaceholder}
              onChange={(e) => setNotes(e.target.value)}
              className="max-h-60 min-h-24 resize-y py-1.5"
            />
          </div>
          <div className="grid gap-2">
            <Label>{t.due}</Label>
            <div className="flex flex-wrap items-center gap-1.5">
              <ToggleGroup
                type="single"
                aria-label={t.due}
                value={dueChoice}
                onValueChange={(choice) => {
                  if (choice === NO_DUE) setDue(undefined);
                  else if (choice) setDue(presets.find((p) => p.preset === choice)?.date);
                }}
                spacing={1.5}
                className="flex-wrap"
              >
                <ToggleGroupItem value={NO_DUE} variant="choice" size="sm" className={CHOICE}>
                  {t.dueNone}
                </ToggleGroupItem>
                {presets.map(({ preset }) => (
                  <ToggleGroupItem key={preset} value={preset} variant="choice" size="sm" className={CHOICE}>
                    {presetLabel[preset]}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              {/* Always the date itself, a preset's too ("Next week" is a day): chosen like a pill only when no preset is. */}
              <Input
                type="date"
                aria-label={t.dueDate}
                value={due ?? ""}
                onChange={(e) => setDue(e.target.value || undefined)}
                className={cn(
                  "h-7 w-auto rounded-md px-2 text-xs md:text-xs",
                  custom ? "border-dp-accent bg-dp-accent-soft text-dp-text" : due ? "text-dp-text" : "text-dp-text-2",
                )}
              />
            </div>
          </div>
          <div className="grid gap-2">
            <Label>{t.priority}</Label>
            {/* The same choices as the due dates above: one h-7 pill, filled once chosen. */}
            <ToggleGroup
              type="single"
              aria-label={t.priority}
              value={priority}
              onValueChange={(p) => p && setPriority(p as KanbanPriority)}
              spacing={1.5}
              className="flex-wrap"
            >
              {KANBAN_PRIORITIES.map((p) => (
                <ToggleGroupItem key={p} value={p} variant="choice" size="sm" className={CHOICE}>
                  <PriorityMark priority={p} />
                  {t.priorities[p]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          {/* A field of the card like the others, not a fourth button of the footer, where it crowded Save. */}
          {onCreateIssue && (
            <div className="grid gap-2">
              <Label>{b.github}</Label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="justify-self-start"
                disabled={creating}
                onClick={async () => {
                  // The issue is made from what the dialog shows: typed changes are saved first.
                  if (!save()) return;
                  setCreating(true);
                  await onCreateIssue();
                  setCreating(false);
                }}
              >
                <CircleDot />
                {creating ? t.github.creatingIssue : t.github.createIssue}
              </Button>
            </div>
          )}
          <DialogFooter>
            {onDelete && (
              <Button type="button" variant="destructive" size="lg" className="sm:mr-auto" onClick={onDelete}>
                {t.remove}
              </Button>
            )}
            <QuietButton onClick={onClose}>{t.cancel}</QuietButton>
            {/* Enabled: a save says what is missing and focuses the title, where a greyed button would not. */}
            <AccentButton type="submit" size="lg" aria-keyshortcuts="Control+Enter Meta+Enter">
              {t.save}
            </AccentButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
