import { Fragment, memo, type ReactNode } from "react";
import { FileDiff } from "lucide-react";
import type { FeedRow } from "@/engine/feed";
import { useMessages } from "@/i18n";
import { chatMessages } from "./messages";
import type { TurnLine } from "./turnLines";

/**
 * For the conversation's rows as drawn, in their order: after a row that ends a turn with changes, its line. Always the
 * same two places, so a line that comes draws no row anew.
 */
export const underTurns = (rows: readonly FeedRow[], lines: ReadonlyMap<string, TurnLine> | undefined, open: ((turn: number) => void) | undefined) =>
  function under(element: ReactNode, i: number) {
    const line = open && lines?.get(rows[i].id);
    return (
      <Fragment key={rows[i].id}>
        {element}
        {line && <TurnRow turn={line.turn} files={line.files} open={open} />}
      </Fragment>
    );
  };

/** What a turn changed, said under where it ended. It takes what it draws alone, so the list drawn again leaves it. */
const TurnRow = memo(function TurnRow({ turn, files, open }: { turn: number; files: number; open: (turn: number) => void }) {
  const t = useMessages(chatMessages);
  return (
    <button
      type="button"
      data-turn-line=""
      onClick={() => open(turn)}
      className="-mt-1 flex w-fit items-center gap-1.5 self-start rounded-sm text-xs text-dp-text-2 underline-offset-2 outline-none hover:text-dp-text hover:underline focus-visible:ring-2 focus-visible:ring-dp-accent/70"
    >
      <FileDiff aria-hidden className="size-3.5 text-dp-text-3" />
      {t.changed(files)}
    </button>
  );
});
