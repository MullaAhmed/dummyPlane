import { useCallback, useEffect, useId, useRef, useState } from "react";
import { tellProcessStopped } from "@/agents/processStopped";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { messages, useMessages } from "@/i18n";
import { agentProcesses, stopAgentProcess, type AgentProcess } from "@/ipc/agentRam";
import { toastError } from "@/lib/errorToast";
import { formatMemory } from "@/lib/format";
import { cn } from "@/lib/utils";
import { nodesMessages } from "@/nodes/messages";
import { HintedButton } from "@/shell/buttons";
import { useRamSamples, useShownRam } from "@/store/agentRam";

/**
 * The memory an agent and all it started hold, at the start of its header's end: a quiet figure, in the warning tone
 * from LARGE_RAM on, its hint and its name saying so too. Its width is the widest figure's, so a sample never moves the
 * row; it stands before the rest, so its first one moves nothing either. A click lists the processes.
 */
export function RamChip({ nodeId }: { nodeId: string }) {
  const t = useMessages(nodesMessages).ram;
  const shown = useShownRam(nodeId);
  if (!shown) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <HintedButton
          variant="ghost"
          size="xs"
          hint={shown.large ? t.hintLarge : t.hint}
          aria-label={t.label(shown.text, shown.large)}
          data-ram={shown.large ? "large" : "usual"}
          className={cn(
            "rounded-md px-1 font-mono text-[length:inherit] font-normal tabular-nums",
            shown.large ? "text-dp-wait hover:text-dp-wait aria-expanded:text-dp-wait" : "text-dp-text-2 hover:text-dp-text",
          )}
        >
          <span className="min-w-[7ch] text-right">{shown.text}</span>
        </HintedButton>
      </PopoverTrigger>
      <RamMenu nodeId={nodeId} shown={shown.text} />
    </Popover>
  );
}

/** A process of the open menu. One that ended keeps its row, saying how, until the menu closes. */
export type ProcessRow = AgentProcess & { over?: "stopped" | "exited" };

const keyOf = ({ pid, created }: Pick<AgentProcess, "pid" | "created">) => `${pid}:${created}`;

/**
 * The rows once `listed` was read again: each in its place, whatever its memory is now, and the new ones last. A row
 * that moved as the pointer reached its Stop would have another process stopped.
 */
export function followRows(rows: readonly ProcessRow[], listed: readonly AgentProcess[]): ProcessRow[] {
  const fresh = new Map(listed.map((one) => [keyOf(one), one]));
  const kept = rows.map((row): ProcessRow => {
    const now = fresh.get(keyOf(row));
    fresh.delete(keyOf(row));
    return now ?? { ...row, over: row.over ?? "exited" };
  });
  return [...kept, ...fresh.values()];
}

/** `shown`: the chip's figure, said at the top until the menu has read its own rows. */
function RamMenu({ nodeId, shown }: { nodeId: string; shown: string }) {
  const t = useMessages(nodesMessages).ram;
  const title = useId();
  const content = useRef<HTMLDivElement>(null);
  return (
    <PopoverContent
      ref={content}
      side="bottom"
      align="end"
      sideOffset={6}
      tabIndex={-1}
      aria-labelledby={title}
      // On the menu, not on its first Stop: the Enter that opened it, pressed twice, must stop nothing.
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        content.current?.focus();
      }}
      data-ram-menu=""
      className="flex w-80 flex-col gap-2"
    >
      <Processes nodeId={nodeId} titleId={title} shown={shown} onGone={() => content.current?.focus()} />
      <p className="text-xs text-dp-text-2">{t.stopNote}</p>
    </PopoverContent>
  );
}

/**
 * The processes, read as the menu opens and again at each sample, under their sum: the chip's figure is the same
 * processes read by the same measure, but at its own moment, up to a sample apart. `onGone`: the Stop that had the
 * keyboard leaves.
 */
function Processes({ nodeId, titleId, shown, onGone }: { nodeId: string; titleId: string; shown: string; onGone: () => void }) {
  const t = useMessages(nodesMessages).ram;
  const samples = useRamSamples();
  const [rows, setRows] = useState<readonly ProcessRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [stopping, setStopping] = useState<string | null>(null);
  // The last reading asked for: an earlier one that answers after it is old.
  const asked = useRef(0);

  const read = useCallback(async () => {
    const turn = ++asked.current;
    try {
      const listed = await agentProcesses(nodeId);
      if (turn !== asked.current) return;
      setRows((before) => followRows(before ?? [], listed));
      setFailed(false);
    } catch {
      if (turn === asked.current) setFailed(true);
    }
  }, [nodeId]);
  useEffect(() => {
    void read();
    return () => void asked.current++;
  }, [read, samples]);

  const stop = async (row: ProcessRow) => {
    setStopping(keyOf(row));
    try {
      const stopped = await stopAgentProcess(nodeId, row);
      if (stopped) tellProcessStopped(nodeId, row.name);
      onGone();
      setRows((before) => before && before.map((one) => (keyOf(one) === keyOf(row) ? { ...one, over: stopped ? "stopped" : "exited" } : one)));
      await read();
    } catch (error) {
      toastError(messages(nodesMessages).ram.stopFailed(row.name), { error });
    } finally {
      setStopping(null);
    }
  };

  const live = rows?.filter((row) => !row.over);
  const head = (
    <div className="flex items-baseline gap-2 text-(length:--text-ui)">
      <h3 id={titleId} className="font-medium">
        {t.title}
      </h3>
      <span data-ram-total className="ml-auto font-mono tabular-nums">
        {live ? formatMemory(live.reduce((sum, row) => sum + row.bytes, 0)) : shown}
      </span>
    </div>
  );
  if (!rows)
    return (
      <>
        {head}
        <p className="text-xs text-dp-text-2">{failed ? t.unread : t.reading}</p>
      </>
    );
  return (
    <>
      {head}
      <ul className="-mx-1 flex max-h-72 flex-col overflow-y-auto px-1">
        {rows.map((row) => (
          <li key={keyOf(row)} data-process={row.pid} className="flex min-h-7 shrink-0 items-center gap-2 text-(length:--text-ui)">
            <span title={row.name} className={cn("min-w-0 flex-1 truncate", row.over && "text-dp-text-3")}>
              {row.name}
            </span>
            {!row.over && <span className="font-mono text-dp-text-2 tabular-nums">{formatMemory(row.bytes)}</span>}
            {/* One column for what ends a process and how it ended, so the figures stand in line whether it is there or not. */}
            <span className={cn("flex justify-end text-xs", row.over ? "text-dp-text-2" : "w-12")}>
              {row.over ? (
                <span role="status">{row.over === "stopped" ? t.stopped : t.exited}</span>
              ) : (
                row.stoppable && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={stopping !== null}
                    aria-label={t.stopNamed(row.name)}
                    onClick={() => void stop(row)}
                    className="font-normal text-dp-text-2 hover:text-dp-danger"
                  >
                    {t.stop}
                  </Button>
                )
              )}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}
