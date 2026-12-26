import { Calendar, CircleDot, KanbanSquare } from "lucide-react";
import { Figures } from "@/components/Figures";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { dueState } from "@/kanban/board";
import { kanbanNodeMessages } from "@/nodes/kanban/messages";
import type { KanbanCard } from "@/nodes/types";
import { nodeNameOf, useNodes } from "@/store/nodes";
import { followerMessages } from "../messages";
import { Card, Missing } from "./NodeCard";
import { Scroller } from "./Scroller";

const CHIP = "inline-flex h-5 max-w-full items-center gap-1 rounded-sm bg-dp-surface px-1.5 text-xs text-dp-text-2";

/** A board, its columns side by side, each scrolling by itself. */
export function BoardCard({ nodeId }: { nodeId: string }) {
  const t = useMessages(kanbanNodeMessages);
  const record = useNodes((s) => s.nodes[nodeId]);
  if (record?.kind !== "kanban") return <Missing text={followerMessages.canvas.missingNode} />;
  const board = record.payload;
  return (
    <Card mark={<KanbanSquare aria-hidden className="size-4 shrink-0 text-dp-text-2" />} name={board.title || t.title} about={board.github?.repo} end={<span className="text-dp-text-2"><Figures text={t.cardCount(Object.keys(board.cards).length)} /></span>}>
      <Scroller className="flex gap-3 overflow-y-hidden p-3">
        {board.columns.map((column) => {
          const cards = column.cardIds.flatMap((id) => board.cards[id] ?? []);
          return (
            <section key={column.id} className="flex w-60 shrink-0 flex-col rounded-lg bg-dp-surface">
              <h3 className="flex h-9 shrink-0 items-center gap-2 px-3 text-(length:--text-ui) font-medium">
                <span className="truncate">{column.title}</span>
                <span className="font-mono text-xs font-normal text-dp-text-2 tabular-nums">{cards.length}</span>
              </h3>
              <Scroller className="flex flex-col gap-2 px-2 pt-0.5 pb-2">
                {cards.map((card) => (
                  <BoardItem key={card.id} card={card} />
                ))}
              </Scroller>
            </section>
          );
        })}
      </Scroller>
    </Card>
  );
}

function BoardItem({ card }: { card: KanbanCard }) {
  const t = useMessages(kanbanNodeMessages);
  const held = useNodes((s) => (card.held ? nodeNameOf(s.nodes[card.held.by]) : ""));
  const who = card.agent || held;
  const overdue = card.due !== undefined && dueState(card.due) === "overdue";
  return (
    <article data-card-id={card.id} className="shrink-0 rounded-md border border-dp-line bg-dp-card px-3 py-2">
      <p className="line-clamp-3 text-(length:--text-ui) leading-snug font-medium break-words">{card.title}</p>
      {card.notes.trim() && <p className="mt-1 line-clamp-2 text-(length:--text-ui) leading-5 break-words text-dp-text-2">{card.notes}</p>}
      {(card.role || card.priority !== "none" || card.due || card.github || who) && (
        <div className="mt-2 flex flex-wrap gap-1">
          {card.role && <span className={cn(CHIP, "border border-dp-line bg-transparent")}><span className="truncate">{card.role}</span></span>}
          {card.priority !== "none" && (
            <span className={cn(CHIP, card.priority === "high" && "font-medium text-dp-text")}>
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
}
