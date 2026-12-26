import { memo, useEffect, useRef, useState, type DragEvent } from "react";
import { Calendar, CircleDot, KanbanSquare, MoreHorizontal, Plus } from "lucide-react";
import { Figures } from "@/components/Figures";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useMessages } from "@/i18n";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { cn } from "@/lib/utils";
import { dueState, type CardDraft } from "@/kanban/board";
import { GreyedItem } from "@/menus/GreyedItem";
import { CardDialog, PriorityMark } from "@/nodes/kanban/CardDialog";
import { KANBAN_CARD_MIME } from "@/nodes/kanban/drag";
import { kanbanNodeMessages } from "@/nodes/kanban/messages";
import { TitleInput } from "@/nodes/kanban/TitleInput";
import type { KanbanCard, KanbanColumn, KanbanPayload } from "@/nodes/types";
import { IconButton } from "@/shell/buttons";
import { nodeNameOf, nodesStore, useNodes } from "@/store/nodes";
import type { CardWords } from "../editWire";
import { editNoticeStore, makeEdit, noticeEdit } from "../edits";
import { followerMessages } from "../messages";
import { Card, Missing } from "./NodeCard";
import { Scroller } from "./Scroller";

const CHIP = "inline-flex h-5 max-w-full items-center gap-1 rounded-sm bg-dp-surface px-1.5 text-xs text-dp-text-2";
const words = followerMessages.edits;

/** The card being written: `from` is as it was when it was opened, which a save replaces; `draft`, words that were not taken. */
type Editing = { columnId: string; draft?: CardDraft; why?: string | null; tries: number } | { from: KanbanCard; draft?: CardDraft; why?: string | null; tries: number };
type Step = "left" | "right" | "up" | "down";
const STEPS: Record<string, Step> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };

/** What is dragged, of which board: a card stays on its own. */
let dragged: { nodeId: string; cardId: string } | null = null;

const boardNow = (nodeId: string): KanbanPayload | null => {
  const record = nodesStore.getState().nodes[nodeId];
  return record?.kind === "kanban" ? record.payload : null;
};

/** Moves a card above the one at `index` of the column's others; past them, to its end. */
function moveTo(nodeId: string, cardId: string, columnId: string, index = Infinity) {
  const others = boardNow(nodeId)?.columns.find((one) => one.id === columnId)?.cardIds.filter((id) => id !== cardId) ?? [];
  void makeEdit("cardMove", { nodeId, cardId, columnId, before: others[index] ?? null });
}

function step(nodeId: string, cardId: string, to: Step) {
  const columns = boardNow(nodeId)?.columns ?? [];
  const from = columns.findIndex((one) => one.cardIds.includes(cardId));
  if (from < 0) return;
  const at = columns[from].cardIds.indexOf(cardId);
  if (to === "up" || to === "down") {
    const index = at + (to === "up" ? -1 : 1);
    if (index >= 0 && index < columns[from].cardIds.length) moveTo(nodeId, cardId, columns[from].id, index);
    return;
  }
  const column = columns[from + (to === "left" ? -1 : 1)];
  if (column) moveTo(nodeId, cardId, column.id);
}

const wordsOf = ({ title, notes, priority, due }: CardDraft): CardWords => ({ title, notes, priority, due: due ?? null });

/** Asks for a delete, and offers to take it back once it is done. */
const deleting = (asked: ReturnType<typeof makeEdit>, said: string) => void asked.then((done) => done && noticeEdit(said, done.id));

/** A board, its columns side by side, each scrolling by itself. What is changed here goes to the window, card by card (`../edits`). */
export function BoardCard({ nodeId }: { nodeId: string }) {
  const t = useMessages(kanbanNodeMessages);
  const record = useNodes((s) => s.nodes[nodeId]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  if (record?.kind !== "kanban") return <Missing text={followerMessages.canvas.missingNode} />;
  const board = record.payload;

  const addColumn = () => {
    const columnId = crypto.randomUUID();
    void makeEdit("columnAdd", { nodeId, columnId, title: t.newColumn });
    setNaming(columnId);
  };
  const save = async (one: Editing, draft: CardDraft) => {
    setEditing(null);
    let done: unknown;
    if ("columnId" in one) done = await makeEdit("cardAdd", { nodeId, cardId: crypto.randomUUID(), columnId: one.columnId, words: wordsOf(draft) });
    else {
      const [was, now] = [wordsOf(one.from), wordsOf(draft)];
      const fields = (Object.keys(now) as (keyof CardWords)[]).filter((field) => now[field] !== was[field]);
      if (fields.length === 0) return;
      const pick = (from: CardWords) => Object.fromEntries(fields.map((field) => [field, from[field]])) as Partial<CardWords>;
      done = await makeEdit("cardEdit", { nodeId, cardId: one.from.id, set: pick(now), was: pick(was) });
    }
    if (done) return;
    // Not taken: the words stay, over the card as it is by now, and the why stands with them.
    const now = "from" in one ? boardNow(nodeId)?.cards[one.from.id] : undefined;
    const [before, after] = ["from" in one && wordsOf(one.from), now && wordsOf(now)];
    const changed = before && after && (Object.keys(after) as (keyof CardWords)[]).some((field) => after[field] !== before[field]);
    const why = changed ? words.cardChanged : editNoticeStore.getState().text;
    if ("columnId" in one) setEditing({ ...one, draft, why, tries: one.tries + 1 });
    else if (now) setEditing({ from: now, draft, why, tries: one.tries + 1 });
    else return;
    noticeEdit(null);
  };
  const written = editing && "from" in editing ? editing.from : undefined;
  const issue = async (cardId: string) => {
    const done = await makeEdit("cardIssue", { nodeId, cardId });
    if (done) noticeEdit(words.issueMade);
    return done !== null;
  };

  return (
    <Card
      mark={<KanbanSquare aria-hidden className="size-4 shrink-0 text-dp-text-2" />}
      name={board.title || t.title}
      about={board.github?.repo}
      end={
        <>
          <span className="text-dp-text-2">
            <Figures text={t.cardCount(Object.keys(board.cards).length)} />
          </span>
          <IconButton label={t.addColumn} onClick={addColumn}>
            <Plus />
          </IconButton>
        </>
      }
    >
      <Scroller className="flex gap-3 overflow-y-hidden p-3">
        {board.columns.map((column, n) => (
          <Column
            key={column.id}
            nodeId={nodeId}
            column={column}
            columns={board.columns}
            cards={column.cardIds.flatMap((id) => board.cards[id] ?? [])}
            place={n}
            naming={naming === column.id}
            onName={(title) => {
              if (title?.trim() && title.trim() !== column.title) void makeEdit("columnName", { nodeId, columnId: column.id, title: title.trim(), was: column.title });
              setNaming(null);
            }}
            onNaming={() => setNaming(column.id)}
            onOpen={(from) => setEditing({ from, tries: 0 })}
            onAdd={() => setEditing({ columnId: column.id, tries: 0 })}
          />
        ))}
      </Scroller>
      {editing && (
        <CardDialog
          key={`${written?.id ?? "new"}:${editing.tries}`}
          t={t}
          open
          title={written ? t.editCard : t.addCardTo(board.columns.find((one) => "columnId" in editing && one.id === editing.columnId)?.title ?? "")}
          initial={written || editing.draft ? ({ id: "", ...written, ...editing.draft } as KanbanCard) : undefined}
          problem={editing.why}
          onClose={() => setEditing(null)}
          onSave={(draft) => void save(editing, draft)}
          onDelete={
            written &&
            (() => {
              setEditing(null);
              deleting(makeEdit("cardGone", { nodeId, cardId: written.id, was: { title: written.title, notes: written.notes } }), words.gone.card);
            })
          }
          onCreateIssue={written && !written.github && board.github ? () => issue(written.id) : undefined}
        />
      )}
    </Card>
  );
}

interface ColumnProps {
  nodeId: string;
  column: KanbanColumn;
  columns: readonly KanbanColumn[];
  cards: readonly KanbanCard[];
  place: number;
  naming: boolean;
  onName: (title: string | null) => void;
  onNaming: () => void;
  onOpen: (card: KanbanCard) => void;
  onAdd: () => void;
}

function Column({ nodeId, column, columns, cards, place, naming, onName, onNaming, onOpen, onAdd }: ColumnProps) {
  const t = useMessages(kanbanNodeMessages);
  /** Above which of its cards the dragged one would land. */
  const [spot, setSpot] = useState<number | null>(null);
  const mine = () => dragged?.nodeId === nodeId;
  const spotAt = (event: DragEvent<HTMLElement>) =>
    [...event.currentTarget.querySelectorAll<HTMLElement>("[data-card-id]")].filter((one) => {
      const { top, height } = one.getBoundingClientRect();
      return one.dataset.cardId !== dragged?.cardId && top + height / 2 < event.clientY;
    }).length;
  const others = columns.filter((one) => one.id !== column.id);
  const moveColumn = (by: -1 | 1) => void makeEdit("columnMove", { nodeId, columnId: column.id, before: others[place + by]?.id ?? null });
  let index = 0;
  return (
    <section
      data-column-id={column.id}
      data-drop-target={spot !== null || undefined}
      aria-label={column.title}
      onDragOver={(event) => {
        if (!mine() || !event.dataTransfer.types.includes(KANBAN_CARD_MIME)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
        setSpot(spotAt(event));
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setSpot(null);
      }}
      onDrop={(event) => {
        setSpot(null);
        if (!mine()) return;
        event.preventDefault();
        event.stopPropagation();
        moveTo(nodeId, dragged!.cardId, column.id, spotAt(event));
      }}
      className="flex w-60 shrink-0 flex-col rounded-lg bg-dp-surface data-drop-target:bg-dp-hover"
    >
      <div data-node-chrome="" className="flex h-9 shrink-0 items-center gap-2 pr-1 pl-3 text-(length:--text-ui)">
        {naming ? (
          <TitleInput initial={column.title} onDone={onName} />
        ) : (
          <h3 className="min-w-0 truncate font-medium" onDoubleClick={onNaming}>
            {column.title}
          </h3>
        )}
        <span className="font-mono text-xs text-dp-text-2 tabular-nums">{cards.length}</span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label={t.columnMenu(column.title)} className="ml-auto">
              <MoreHorizontal />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onSelect={() => requestAnimationFrame(onNaming)}>{t.rename}</DropdownMenuItem>
            <GreyedItem why={place === 0 ? words.columnFirst : null} onSelect={() => moveColumn(-1)}>
              {words.columnLeft}
            </GreyedItem>
            <GreyedItem why={place === columns.length - 1 ? words.columnLast : null} onSelect={() => moveColumn(1)}>
              {words.columnRight}
            </GreyedItem>
            <DropdownMenuSeparator />
            <GreyedItem variant="destructive" why={columns.length === 1 ? words.columnOnly : null} onSelect={() => deleting(makeEdit("columnGone", { nodeId, columnId: column.id, cardIds: [...column.cardIds] }), words.gone.column)}>
              {t.removeColumn}
            </GreyedItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <Scroller className="flex flex-col gap-2 px-2 pt-0.5 pb-1">
        {cards.map((card, n) => {
          const here = card.id === dragged?.cardId ? -1 : index++;
          return (
            <div key={card.id} className="contents">
              {spot !== null && here === spot && <DropLine />}
              <BoardItem nodeId={nodeId} card={card} columnId={column.id} columns={columns} first={n === 0} last={n === cards.length - 1} onOpen={onOpen} />
            </div>
          );
        })}
        {spot !== null && spot >= index && <DropLine />}
      </Scroller>
      <div className="shrink-0 px-2 pt-0.5 pb-2">
        <Button variant="ghost" size="sm" data-new-card="" onClick={onAdd} className="w-full justify-start gap-2 px-2 text-xs font-normal text-dp-text-2 hover:text-dp-text">
          <Plus />
          {t.newCard}
        </Button>
      </div>
    </section>
  );
}

/** It stands in the gap that is there: no card moves for it. */
const DropLine = () => <div data-drop-line="" className="-my-[5px] h-0.5 shrink-0 rounded-full bg-dp-accent" />;

interface ItemProps {
  nodeId: string;
  card: KanbanCard;
  columnId: string;
  columns: readonly KanbanColumn[];
  first: boolean;
  last: boolean;
  onOpen: (card: KanbanCard) => void;
}

const BoardItem = memo(
  function BoardItem({ nodeId, card, columnId, columns, first, last, onOpen }: ItemProps) {
    const t = useMessages(kanbanNodeMessages);
    const held = useNodes((s) => (card.held ? nodeNameOf(s.nodes[card.held.by]) : ""));
    const who = card.agent || held;
    const overdue = card.due !== undefined && dueState(card.due) === "overdue";
    const button = useRef<HTMLButtonElement>(null);
    const [dragging, setDragging] = useState(false);
    // Its keys stop here: the canvas under it would move the board on an arrow.
    useNativeKeyDown(button, (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        return onOpen(card);
      }
      const to = STEPS[event.key];
      if (!to || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      landing = card.id;
      step(nodeId, card.id, to);
    });
    // Moved from the keyboard into another column, it is drawn there anew: the keyboard goes with it.
    useEffect(() => {
      if (landing !== card.id) return;
      landing = null;
      button.current?.focus();
    }, [card.id]);
    return (
      <article
        data-card-id={card.id}
        draggable
        onDragStart={(event) => {
          event.stopPropagation();
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData(KANBAN_CARD_MIME, JSON.stringify({ nodeId, cardId: card.id }));
          dragged = { nodeId, cardId: card.id };
          setDragging(true);
        }}
        onDragEnd={() => {
          dragged = null;
          setDragging(false);
        }}
        onClick={() => onOpen(card)}
        className={cn(
          "group/card relative shrink-0 cursor-grab rounded-md border border-dp-line bg-dp-card px-3 py-2 hover:border-dp-text-3 active:cursor-grabbing has-[[data-card-open]:focus-visible]:ring-2 has-[[data-card-open]:focus-visible]:ring-dp-accent/70",
          dragging && "opacity-40",
        )}
      >
        <button ref={button} type="button" data-card-open="" aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown" className="block w-full pr-6 text-left text-(length:--text-ui) leading-snug font-medium break-words focus-visible:outline-none">
          <span className="line-clamp-3">{card.title}</span>
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label={t.card.menu} onClick={(event) => event.stopPropagation()} className="absolute top-1.5 right-1.5 size-6 opacity-0 group-focus-within/card:opacity-100 group-hover/card:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100">
              <MoreHorizontal />
            </IconButton>
          </DropdownMenuTrigger>
          {/* Portalled, but its clicks still bubble through React to the card, which would open its dialog. */}
          <DropdownMenuContent align="end" className="w-48" onClick={(event) => event.stopPropagation()}>
            {columns.length > 1 && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>{t.card.moveTo}</DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-48">
                  {columns.map(
                    (one) =>
                      one.id !== columnId && (
                        <DropdownMenuItem key={one.id} onSelect={() => moveTo(nodeId, card.id, one.id)}>
                          <span className="min-w-0 truncate">{one.title}</span>
                        </DropdownMenuItem>
                      ),
                  )}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}
            <GreyedItem why={first ? t.card.alreadyFirst : null} onSelect={() => step(nodeId, card.id, "up")}>
              {t.card.moveUp}
              <DropdownMenuShortcut>Alt+↑</DropdownMenuShortcut>
            </GreyedItem>
            <GreyedItem why={last ? t.card.alreadyLast : null} onSelect={() => step(nodeId, card.id, "down")}>
              {t.card.moveDown}
              <DropdownMenuShortcut>Alt+↓</DropdownMenuShortcut>
            </GreyedItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => deleting(makeEdit("cardGone", { nodeId, cardId: card.id, was: { title: card.title, notes: card.notes } }), words.gone.card)}>
              {t.remove}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {card.notes.trim() && <p className="mt-1 line-clamp-2 text-(length:--text-ui) leading-5 break-words text-dp-text-2">{card.notes}</p>}
        {(card.role || card.priority !== "none" || card.due || card.github || who) && (
          <div className="mt-2 flex flex-wrap gap-1">
            {card.role && <span className={cn(CHIP, "border border-dp-line bg-transparent")}><span className="truncate">{card.role}</span></span>}
            {card.priority !== "none" && (
              <span className={cn(CHIP, card.priority === "high" && "font-medium text-dp-text")}>
                <PriorityMark priority={card.priority} />
                {t.priorities[card.priority]}
              </span>
            )}
            {card.due && (
              <span className={cn(CHIP, overdue && "bg-dp-danger/15 text-dp-text")}>
                <Calendar aria-hidden className={cn("size-3", overdue && "text-dp-danger")} />
                {overdue && <span className="sr-only">{t.overdue}:</span>}
                {card.due}
              </span>
            )}
            {card.github && (
              <span className={cn(CHIP, "font-mono")}>
                <CircleDot aria-hidden className="size-3" />#{card.github.number}
              </span>
            )}
            {who && (
              <span className={cn(CHIP, card.agentStatus && "text-dp-wait")} title={card.agentStatus ? t.agentAlert[card.agentStatus](who) : t.agentChip(who)}>
                <span className="truncate">{who}</span>
              </span>
            )}
          </div>
        )}
      </article>
    );
  },
  (a, b) => a.card === b.card && a.columnId === b.columnId && a.columns === b.columns && a.first === b.first && a.last === b.last,
);
/** The card a key moved, until it is drawn where it went. */
let landing: string | null = null;
