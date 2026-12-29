import { useId, useMemo, useState } from "react";
import { ChevronRight, TriangleAlert, X } from "lucide-react";
import { ICONS } from "@/commands/icons";
import { EmptyState } from "@/components/EmptyState";
import { Figures } from "@/components/Figures";
import { InlineProblem } from "@/components/InlineProblem";
import { PanelToggleItem } from "@/components/PanelTabs";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { FILE_STATUS } from "@/review/DiffRow";
import { CutHint, PathTail } from "@/review/PathTail";
import { parseDiff } from "@/review/review";
import { AccentButton, IconButton } from "@/shell/buttons";
import { PaneHead } from "../ChatBeside";
import { DiffGrid } from "./DiffGrid";
import { changesMessages } from "./messages";
import type { ChangesActions, ChangesShown } from "./shown";
import { figuresOf, filesOf, type ShownFile } from "./view";

/** More turns than this, and they are a menu. */
const TURN_BUTTONS = 3;

/** What a chat changed: all of it or one turn's, file by file, with comments to send back. */
export function ChangesView({ shown, actions }: { shown: ChangesShown; actions: ChangesActions }) {
  const t = useMessages(changesMessages);
  const files = useMemo(() => filesOf(shown.groups), [shown.groups]);
  // The file being read stays when the changes are read again, while it is still among them.
  const [picked, setPicked] = useState<string | null>(null);
  const file = files.find((one) => one.id === picked) ?? files[0] ?? null;
  const sum = figuresOf(files);

  return (
    <>
      <PaneHead
        id="changes"
        aside={
          shown.state === "ready" && sum.files > 0 ? (
            <span data-changes-figures="">
              <Figures text={t.figures(sum.files)} /> <span data-diff-tint="" className="font-mono text-dp-ok tabular-nums">+{sum.additions}</span>{" "}
              <span data-diff-tint="" className="font-mono text-dp-danger tabular-nums">−{sum.deletions}</span>
            </span>
          ) : undefined
        }
      >
        <IconButton label={t.refresh} onClick={actions.refresh}>
          <ICONS.refresh />
        </IconButton>
      </PaneHead>
      {shown.state !== "noTurns" && shown.state !== "noRepo" && <Toolbar shown={shown} actions={actions} />}
      {shown.state === "ready" && shown.problem && (
        <InlineProblem place="band" title={t.failed} error={shown.problem.message || undefined} action={{ label: t.retry, onClick: actions.refresh }} />
      )}
      <Body shown={shown} actions={actions} files={files} file={file} onPick={setPicked} />
      {shown.comments.length > 0 && <Foot shown={shown} actions={actions} files={files} onPick={setPicked} />}
    </>
  );
}

function Toolbar({ shown, actions }: { shown: ChangesShown; actions: ChangesActions }) {
  const t = useMessages(changesMessages);
  const value = shown.turn === null ? "all" : String(shown.turn);
  const pick = (next: string) => next && actions.pickTurn(next === "all" ? null : Number(next));
  return (
    <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-1 border-b border-dp-line px-2 py-1">
      {shown.turns.length > TURN_BUTTONS ? (
        <Select value={value} onValueChange={pick}>
          <SelectTrigger size="sm" aria-label={t.scope} data-turn-menu="">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t.all}</SelectItem>
            {shown.turns.map((turn) => (
              <SelectItem key={turn} value={String(turn)}>
                {t.turn(turn)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <ToggleGroup type="single" spacing={1} aria-label={t.scope} value={value} onValueChange={pick}>
          <PanelToggleItem value="all">{t.all}</PanelToggleItem>
          {shown.turns.map((turn) => (
            <PanelToggleItem key={turn} value={String(turn)}>
              {t.turn(turn)}
            </PanelToggleItem>
          ))}
        </ToggleGroup>
      )}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-pressed={shown.hideSpaces}
        onClick={() => actions.setHideSpaces(!shown.hideSpaces)}
        className={cn("ml-auto text-dp-text-2", shown.hideSpaces && "bg-dp-accent-soft text-dp-text dp-on-soft hover:bg-dp-accent-soft")}
      >
        {t.hideSpaces}
      </Button>
    </div>
  );
}

interface BodyProps {
  shown: ChangesShown;
  actions: ChangesActions;
  files: readonly ShownFile[];
  file: ShownFile | null;
  onPick: (id: string) => void;
}

function Body({ shown, actions, files, file, onPick }: BodyProps) {
  const t = useMessages(changesMessages);
  if (shown.state === "noTurns") return <EmptyState>{t.noTurns}</EmptyState>;
  if (shown.state === "noRepo") return <EmptyState>{t.noRepo}</EmptyState>;
  if (shown.state === "reading") return <EmptyState grace>{t.reading}</EmptyState>;
  if (shown.state === "failed") {
    const offline = shown.problem?.reason === "not-connected";
    return <InlineProblem title={offline ? t.notConnected : t.failed} error={offline ? undefined : shown.problem?.message} action={offline ? undefined : { label: t.retry, onClick: actions.refresh }} />;
  }
  if (!file) {
    if (shown.spacesOnly)
      return (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-6">
          <p className="text-xs text-dp-text-2">{t.spacesOnly}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => actions.setHideSpaces(false)}>
            {t.showSpaces}
          </Button>
        </div>
      );
    return <EmptyState>{shown.turn === null ? t.noChange : t.noChangeInTurn(shown.turn)}</EmptyState>;
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {shown.truncated && (
        <p data-truncated="" className="flex shrink-0 items-start gap-2 border-b border-dp-line px-3 py-1.5 text-xs leading-4 text-dp-text-2">
          <TriangleAlert aria-hidden className="size-3.5 shrink-0 text-dp-wait" />
          {t.truncated}
        </p>
      )}
      <div className="flex min-h-0 flex-1 flex-col @[40rem]/beside:flex-row">
        <FileList shown={shown} file={file} onPick={onPick} />
        <FileMenu shown={shown} files={files} file={file} onPick={onPick} />
        <FileDiff key={file.id} shown={shown} actions={actions} file={file} />
      </div>
    </div>
  );
}

/** The word a file's row says of what happened to it, beside its letter: nothing for a file just changed. */
function words(t: typeof changesMessages, file: ShownFile): string {
  return [file.kind === "modified" ? "" : t.kinds[file.kind], file.binary ? t.binary : ""].filter(Boolean).join(", ");
}

/** The files at the left, where the pane is wide enough for both. */
function FileList({ shown, file, onPick }: { shown: ChangesShown; file: ShownFile; onPick: (id: string) => void }) {
  const t = useMessages(changesMessages);
  return (
    <nav aria-label={t.files} className="hidden w-60 shrink-0 overflow-y-auto border-r border-dp-line py-1 @[40rem]/beside:block">
      {shown.groups.map((group) => (
        <section key={group.name} aria-label={group.name || undefined}>
          {group.name && <p className="dp-label truncate px-3 pt-2 pb-1">{group.name}</p>}
          <ul>
            {group.files.map((one) => (
              <li key={one.id}>
                <CutHint label={one.previousPath ? `${one.previousPath} → ${one.path}` : one.path}>
                  <FileRow file={one} current={one.id === file.id} onPick={onPick} />
                </CutHint>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}

function FileRow({ file, current, onPick, ...props }: { file: ShownFile; current: boolean; onPick: (id: string) => void }) {
  const t = useMessages(changesMessages);
  const said = words(t, file);
  return (
    <button
      {...props}
      type="button"
      data-file={file.fullPath}
      aria-current={current || undefined}
      onClick={() => onPick(file.id)}
      className={cn(
        "flex w-full min-w-0 items-center gap-2 px-3 py-1 text-left text-(length:--text-ui) outline-none hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset",
        current && "bg-dp-accent-soft dp-on-soft hover:bg-dp-accent-soft",
      )}
    >
      <FileMark file={file} current={current} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="truncate leading-5 text-dp-text">{file.name}</span>
          {said && <span className="shrink-0 text-xs text-dp-text-2">{said}</span>}
        </span>
        {file.folder && (
          <span className="flex font-mono text-xs leading-4 text-dp-text-2">
            <PathTail path={file.folder} />
          </span>
        )}
      </span>
      <Counts file={file} current={current} />
    </button>
  );
}

/** Its letter, for the eye: the word is read, and written beside the name when it says more than "changed". */
function FileMark({ file, current }: { file: ShownFile; current: boolean }) {
  const t = useMessages(changesMessages);
  return (
    <>
      <span aria-hidden className={cn("w-3 shrink-0 font-mono text-xs font-medium", current ? "text-dp-text-2" : FILE_STATUS[file.kind].tone)}>
        {t.letters[file.kind]}
      </span>
      {file.kind === "modified" && <span className="sr-only">{t.kinds.modified}</span>}
    </>
  );
}

function Counts({ file, current }: { file: ShownFile; current: boolean }) {
  return (
    <span className="shrink-0 font-mono text-xs tabular-nums">
      <span data-diff-tint="" className={current ? "text-dp-text-2" : "text-dp-ok"}>+{file.additions}</span> <span data-diff-tint="" className={current ? "text-dp-text-2" : "text-dp-danger"}>−{file.deletions}</span>
    </span>
  );
}

/** The files as a menu over the diff, where the pane is too narrow for a list beside it. */
function FileMenu({ shown, files, file, onPick }: { shown: ChangesShown; files: readonly ShownFile[]; file: ShownFile; onPick: (id: string) => void }) {
  const t = useMessages(changesMessages);
  return (
    <div className="shrink-0 border-b border-dp-line px-2 py-1 @[40rem]/beside:hidden">
      <Select value={file.id} onValueChange={onPick}>
        <SelectTrigger size="sm" aria-label={t.pickFile} data-file-menu="" className="w-full min-w-0">
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <FileMark file={file} current={false} />
            <span className="flex min-w-0 flex-1 font-mono text-xs">
              <PathTail path={file.fullPath} />
            </span>
            <span className="sr-only">
              <SelectValue />
            </span>
            <span className="shrink-0 font-mono text-xs text-dp-text-2 tabular-nums">
              {files.indexOf(file) + 1}/{files.length}
            </span>
          </span>
        </SelectTrigger>
        <SelectContent className="max-w-[min(28rem,90vw)]">
          {shown.groups.map((group) => (
            <SelectGroup key={group.name}>
              {group.name && <SelectLabel>{group.name}</SelectLabel>}
              {group.files.map((one) => (
                <SelectItem key={one.id} value={one.id}>
                  <FileMark file={one} current={false} />
                  <span className="min-w-0 truncate font-mono text-xs">{one.path}</span>
                  {words(t, one) && <span className="text-xs text-dp-text-2">{words(t, one)}</span>}
                  <Counts file={one} current={false} />
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function FileDiff({ shown, actions, file }: { shown: ChangesShown; actions: ChangesActions; file: ShownFile }) {
  const t = useMessages(changesMessages);
  const diff = useMemo(() => parseDiff(file.patch), [file.patch]);
  const own = useMemo(() => shown.comments.filter((kept) => kept.fileId === file.id), [shown.comments, file.id]);
  const note = [file.previousPath ? t.renamedFrom(file.previousPath) : "", file.cut ? t.cutFile : ""].filter(Boolean).join(" · ");
  return (
    <div data-diff-of={file.fullPath} className="flex min-h-0 min-w-0 flex-1 flex-col">
      {note && <p className="shrink-0 border-b border-dp-line px-3 py-1 text-xs break-words text-dp-text-2">{note}</p>}
      {file.binary || diff.binary ? (
        <EmptyState>{t.binaryNoDiff}</EmptyState>
      ) : diff.lines.length === 0 ? (
        <EmptyState>{t.noContentDiff}</EmptyState>
      ) : (
        <DiffGrid path={file.fullPath} lines={diff.lines} comments={own} onKeep={(comment) => actions.keep(file.id, comment)} onRemove={actions.remove} onWriting={actions.setWriting} />
      )}
    </div>
  );
}

/** The comments waiting to be sent, under the pane: folded to their count. */
function Foot({ shown, actions, files, onPick }: { shown: ChangesShown; actions: ChangesActions; files: readonly ShownFile[]; onPick: (id: string) => void }) {
  const t = useMessages(changesMessages);
  const [open, setOpen] = useState(false);
  const list = useId();
  // What has to be seen opens the list by itself.
  const unfolded = open || shown.gone.size > 0;
  return (
    <footer data-comments="" className="flex max-h-[40%] shrink-0 flex-col gap-1 border-t border-dp-line px-2 py-2">
      {unfolded && (
        <ul id={list} className="flex min-h-0 flex-col overflow-y-auto">
          {shown.comments.map(({ comment, fileId }) => (
            <li key={comment.id} className="flex items-start gap-1">
              <button
                type="button"
                disabled={!files.some((file) => file.id === fileId)}
                onClick={() => onPick(fileId)}
                className="min-w-0 flex-1 rounded-md px-1 py-0.5 text-left outline-none enabled:hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-dp-accent/70"
              >
                <span className="flex font-mono text-xs text-dp-text-2">
                  <PathTail path={comment.path} />
                  <span className="shrink-0 pl-2">{comment.range}</span>
                </span>
                <span className="block truncate text-(length:--text-ui) leading-5 text-dp-text">{comment.note}</span>
                {shown.gone.has(comment.id) && (
                  <span data-gone="" className="flex items-center gap-1 text-xs text-dp-text-2">
                    <TriangleAlert aria-hidden className="size-3 text-dp-wait" />
                    {t.gone}
                  </span>
                )}
              </button>
              <IconButton label={t.removeOf(comment.range)} onClick={() => actions.remove(comment.id)}>
                <X />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      {shown.notSent && (
        <p role="alert" className="px-1 text-xs text-dp-danger">
          {t.notSent}
        </p>
      )}
      <div className="flex items-center gap-2">
        <Button type="button" variant="ghost" size="sm" aria-expanded={unfolded} aria-controls={list} onClick={() => setOpen(!unfolded)} className="text-dp-text-2">
          <ChevronRight aria-hidden className={cn("size-3.5", unfolded && "rotate-90")} />
          <Figures text={t.count(shown.comments.length)} />
        </Button>
        <AccentButton size="sm" className="ml-auto" data-send-comments="" disabled={shown.sending} onClick={actions.send}>
          {t.sendTo(shown.name)}
        </AccentButton>
      </div>
    </footer>
  );
}
