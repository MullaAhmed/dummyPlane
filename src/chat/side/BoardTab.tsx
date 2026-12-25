import { useMemo, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMessages } from "@/i18n";
import { KanbanNode } from "@/nodes/kanban/KanbanNode";
import { boardsAround, cardsAround, useAround } from "./around";
import { chatSideMessages } from "./messages";

/**
 * The Kanban boards wired to the chat, one at a time: the canvas's own board (`KanbanNode`) on the same record, so what
 * is added, edited or moved here is so there. It opens on the board of the card the agent carries, that card marked.
 */
export function BoardTab({ nodeId }: { nodeId: string }) {
  const t = useMessages(chatSideMessages).board;
  const boards = useAround(boardsAround, nodeId);
  const cards = useAround(cardsAround, nodeId);
  const [picked, setPicked] = useState<string | null>(null);
  const board = boards.find(({ id }) => id === picked) ?? boards.find(({ id }) => cards.some(({ boardId }) => boardId === id)) ?? boards[0];
  // The same array while its cards are the same: the board draws its cards again only for a change.
  const boardId = board?.id;
  const own = useMemo(() => cards.filter((card) => card.boardId === boardId).map(({ cardId }) => cardId), [cards, boardId]);
  // With several, the one picked is named by what picks it, in the board's own head: its title shows once.
  const picker = useMemo(
    () =>
      boards.length > 1 && boardId ? (
        <Select value={boardId} onValueChange={setPicked}>
          <SelectTrigger size="sm" aria-label={t.pick} className="-ml-1 h-7 min-w-0 border-transparent bg-transparent px-1.5 hover:border-transparent text-(length:--text-ui) font-medium text-dp-text hover:bg-dp-hover">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {boards.map(({ id, title }) => (
              <SelectItem key={id} value={id}>
                {title || t.untitled}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : undefined,
    [boards, boardId, t],
  );
  if (!board) return <EmptyState>{t.none}</EmptyState>;
  return (
    <div className="min-h-0 flex-1">
      <KanbanNode key={board.id} nodeId={board.id} beside={own} head={picker} />
    </div>
  );
}
