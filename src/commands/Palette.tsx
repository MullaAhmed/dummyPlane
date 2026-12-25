import { useEffect, useMemo, useState } from "react";
import { Command } from "cmdk";
import { FileText, History } from "lucide-react";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { recentPress } from "@/lib/nearPress";
import { FLOAT_INSET, TOP_ROW_HEIGHT } from "@/shell/layout";
import { OVERLAY_TOP } from "@/shell/overlayBounds";
import { useProjects } from "@/store/projects";
import { useFileIndex } from "@/studio/fileIndex";
import { parseFileQuery, rankFiles } from "@/studio/fileSearch";
import { openInCodeStudio } from "@/studio/navigate";
import { runCommand } from "./command";
import { functionSections, recentSection } from "./functions";
import { goToSections } from "./goTo";
import { GoToRow } from "./GoToRow";
import { goTo } from "./goToRun";
import { commandsMessages } from "./messages";
import { closePalette, modeOf, setPaletteQuery, stripPrefix, usePalette } from "./paletteState";
import { agentsStore, useAgents } from "@/agents/agentsStore";
import { useDefaultAgent } from "@/agents/defaultAgent";
import { useFleetTypeChoices } from "@/fleetTypes/choice";
import { loopCommands } from "@/loops/commands";
import { presetCommands } from "@/presets/commands";
import { presetsStore, usePresets } from "@/presets/store";
import { requestUi } from "./uiRequests";
import { rememberFunction, useRecentFunctions } from "./recent";
import { withFleetTypes, withLaunchOrder } from "./catalog/fleetTypes";
import { COMMANDS } from "./registry";
import { useGoToData } from "./useGoToData";

// Section titles like `.dp-label`, sentence case (a component class takes no variant in Tailwind 4):
// closer to their own rows than to the section above.
const HEADING =
  "[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-dp-text-2 [&_[cmdk-group:first-child]_[cmdk-group-heading]]:pt-1";
// No fade on a row: the selection follows the arrow keys, many times a day, and snaps.
// Selected, its hints, paths and line numbers step up from text-3 to text-2 (dp-on-soft, index.css).
const ITEM =
  "flex h-8 cursor-default items-center gap-2 rounded-md px-2.5 text-(length:--text-ui) text-dp-text-2 data-[selected=true]:bg-dp-accent-soft data-[selected=true]:dp-on-soft";

const WIDTH = 560;

/** The palette, under the title bar: under the bar's button that opened it, else centred; rendered only while open. */
export function Palette() {
  const open = usePalette((s) => s.open);
  const openings = usePalette((s) => s.openings);
  return open ? <PaletteBody key={openings} /> : null;
}

function PaletteBody() {
  const t = useMessages(commandsMessages).palette;
  const go = useMessages(commandsMessages).goTo;
  // Pressed in the title bar (the search field): it opens under that button (lib/nearPress.ts), kept in the window.
  const [from] = useState(() => {
    const press = recentPress();
    if (!press || press.box.bottom > TOP_ROW_HEIGHT) return null;
    const width = Math.min(WIDTH, window.innerWidth - 2 * FLOAT_INSET);
    const middle = (press.box.left + press.box.right) / 2 - width / 2;
    return Math.round(Math.max(FLOAT_INSET, Math.min(middle, window.innerWidth - width - FLOAT_INSET)));
  });
  const query = usePalette((s) => s.query);
  const context = usePalette((s) => s.context);
  const mode = modeOf(query);
  const search = stripPrefix(query);
  const goToData = useGoToData();
  // "Launch …" greys the agents not found: look again when the functions open, and follow the answer.
  useEffect(() => {
    if (mode !== "functions") return;
    void agentsStore.getState().load().catch(() => undefined);
    void presetsStore.getState().load().catch(() => undefined);
  }, [mode]);
  const recent = useRecentFunctions();
  const goToList = mode === "goTo" ? goToSections(goToData.items, search) : [];
  // The saved team presets add their lines to the registry's.
  const presets = usePresets((s) => s.presets);
  const loops = useMemo(() => loopCommands(), []);
  // The repo's fleet types add a line to each way of making a fleet: "Fleet: <type>", "Link a Fleet: <type>".
  const fleetTypes = useFleetTypeChoices();
  // "Launch …" lines in the launch lists' order: the Default agent first, no CLI by its place in the catalog (D-6).
  const found = useAgents((s) => s.agents);
  const launchChoice = useDefaultAgent((s) => s.choice + "/" + s.last);
  const commands = useMemo(
    () => [...withLaunchOrder(withFleetTypes(COMMANDS, fleetTypes), found), ...presetCommands(presets), ...loops],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the Default agent is read from its store: a change of it re-orders.
    [fleetTypes, presets, loops, found, launchChoice],
  );
  const projectId = useProjects((s) => (s.view === "project" ? s.activeId : null));
  const fileIndex = useFileIndex(mode === "goTo" ? projectId : null);
  const fileQuery = parseFileQuery(search);
  // Files only while searching: the project's whole tree would bury the nodes.
  const files = mode === "goTo" && fileQuery.text ? rankFiles(fileIndex.files, fileQuery.text, FILE_LIMIT) : [];
  // `App.tsx:42`, a dot or a slash: a file is sought, its section comes first.
  const filesFirst = fileQuery.line !== undefined || /[./]/.test(fileQuery.text);
  const goToBusy = mode === "goTo" && (goToData.loading || (fileIndex.loading && fileQuery.text !== ""));
  const functionList = mode === "functions" && context ? functionSections(commands, context, search, recent) : [];
  const keys =
    mode === "goTo"
      ? (filesFirst ? [...files.map(fileKey), ...goToList.flatMap((s) => s.items.map((i) => i.key))] : [...goToList.flatMap((s) => s.items.map((i) => i.key)), ...files.map(fileKey)])
      : functionList.flatMap((s) => s.items.filter((l) => l.disabled === null).map((l) => l.command.id));
  // What a screen reader hears once the list settles: the count, No results or Loading (WCAG 4.1.3).
  // cmdk's Empty is role="presentation", so the list alone says nothing when it is empty.
  const rows = mode === "goTo" ? files.length + goToList.reduce((n, s) => n + s.items.length, 0) : functionList.reduce((n, s) => n + s.items.length, 0);
  // Past chats stand on no canvas: a search ends on the way to them.
  const past = mode === "goTo" && projectId !== null ? search.trim() : "";
  const status = goToBusy ? t.loading : rows === 0 ? t.empty : t.results(rows);
  const announced = useSettled(status, STATUS_SETTLE_MS);
  const [chosen, setChosen] = useState("");
  // The first line is chosen when it opens and after each keystroke.
  useEffect(() => setChosen(""), [query]);
  if (past) keys.push(PAST_KEY);
  const value = keys.includes(chosen) ? chosen : (keys[0] ?? "");

  return (
    <div data-palette-backdrop className="fixed inset-0 z-50" onPointerDown={(e) => e.target === e.currentTarget && closePalette()}>
      {/* dp-glass-strong carries the opaque surface, hairline and floating shadow, as for every menu. */}
      <div
        className="dp-glass-strong absolute overflow-hidden rounded-lg"
        style={{ top: OVERLAY_TOP, width: `min(${WIDTH}px, calc(100vw - 32px))`, ...(from === null ? { left: "50%", translate: "-50%" } : { left: from }) }}
      >
        <Command
          label={t.label}
          shouldFilter={false}
          loop
          value={value}
          onValueChange={setChosen}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              // Placement and link modes end on Escape at the window: not this one.
              e.stopPropagation();
              closePalette();
            }
            // The keyboard never leaves an open palette.
            if (e.key === "Tab") e.preventDefault();
          }}
        >
          {/* No ring: the field has the keyboard for as long as the palette is open, so its caret and the line under it say it. */}
          <Command.Input
            autoFocus
            value={query}
            onValueChange={setPaletteQuery}
            placeholder={mode === "goTo" ? t.placeholderGoTo : t.placeholderFunctions}
            className="h-10 w-full border-b border-dp-line bg-transparent px-3.5 text-(length:--text-ui) text-dp-text outline-none placeholder:text-dp-text-3"
          />
          {/* 4 px in, rows 10 px in: every row's text starts 14 px in, on the field's own line. */}
          <Command.List className={`max-h-[420px] overflow-y-auto p-1 ${HEADING}`}>
            {filesFirst && <FileSection files={files} line={fileQuery.line} column={fileQuery.column} />}
            {mode === "goTo" &&
              goToList.map((section) => (
                <Command.Group key={section.kind} heading={section.label}>
                  {section.items.map((item) => (
                    <Command.Item
                      key={item.key}
                      value={item.key}
                      className={ITEM}
                      onSelect={() => {
                        closePalette();
                        goTo(item);
                      }}
                    >
                      <GoToRow item={item} />
                    </Command.Item>
                  ))}
                </Command.Group>
              ))}
            {!filesFirst && <FileSection files={files} line={fileQuery.line} column={fileQuery.column} />}
            {past && (
              <Command.Item
                value={PAST_KEY}
                className={ITEM}
                onSelect={() => {
                  closePalette();
                  requestUi({ kind: "openConversation", words: past });
                }}
              >
                <History className="size-3.5 shrink-0 text-dp-text-2" />
                <span className="truncate text-dp-text">{go.conversations(past)}</span>
              </Command.Item>
            )}
            {mode === "functions" &&
              context &&
              functionList.map((section) => (
                <Command.Group key={section.label} heading={section.label}>
                  {section.items.map((line) => (
                    <Command.Item
                      key={line.command.id}
                      value={line.command.id}
                      disabled={line.disabled !== null}
                      className={ITEM}
                      onSelect={() => {
                        rememberFunction(line.command.id);
                        closePalette();
                        runCommand(line.command, context);
                      }}
                    >
                      {/* A line that cannot run is greyed by its ink, the reason beside it in the same one: opacity would take the reason under 4.5:1. */}
                      <span className={line.disabled !== null ? "truncate text-dp-text-3" : "truncate text-dp-text"}>{line.label}</span>
                      {/* A recent line tells where it comes from: "Rename" of which terminal. */}
                      {section.label === recentSection() && <span className="shrink-0 text-xs text-dp-text-3">{line.section}</span>}
                      {line.disabled !== null ? (
                        <span className="ml-auto shrink-0 text-xs text-dp-text-3">{line.disabled}</span>
                      ) : (
                        line.hint && <span className="ml-auto shrink-0 font-mono text-xs text-dp-text-3">{line.hint}</span>
                      )}
                    </Command.Item>
                  ))}
                </Command.Group>
              ))}
            {goToBusy && <div className="px-2.5 py-4 text-center text-xs text-dp-text-2">{t.loading}</div>}
            {!goToBusy && <Command.Empty className="px-2.5 py-4 text-center text-xs text-dp-text-2">{t.empty}</Command.Empty>}
          </Command.List>
          {/* Outside the listbox: a status is not one of its options. */}
          <span role="status" aria-live="polite" className="sr-only">
            {announced}
          </span>
          <footer className="border-t border-dp-line px-3.5 py-1.5 text-xs text-dp-text-3">{t.footer}</footer>
        </Command>
      </div>
    </div>
  );
}

const PAST_KEY = "past-conversations";
const FILE_LIMIT = 30;
/** How long the list rests before its status is read out: not at every keystroke. */
export const STATUS_SETTLE_MS = 400;

/** `value` once it has stayed the same for `ms`. */
function useSettled(value: string, ms: number): string {
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return settled;
}
const fileKey = (path: string) => `file:${path}`;

/** The project's files matching the search (Ctrl+P `file:line`): one opens in the Code Studio, at its line. */
function FileSection({ files, line, column }: { files: readonly string[]; line?: number; column?: number }) {
  const t = useMessages(commandsMessages).goTo;
  if (files.length === 0) return null;
  return (
    <Command.Group heading={t.sections.file}>
      {files.map((path) => {
        const cut = path.lastIndexOf("/");
        return (
          <Command.Item
            key={path}
            value={fileKey(path)}
            className={ITEM}
            onSelect={() => {
              closePalette();
              void openInCodeStudio(path, line, column).catch((error: unknown) => toastError(t.openFileFailed, { error }));
            }}
          >
            <FileText className="size-3.5 shrink-0 text-dp-text-3" />
            <span className="truncate font-medium text-dp-text">{path.slice(cut + 1)}</span>
            {cut > 0 && <span className="truncate text-dp-text-3">{path.slice(0, cut)}</span>}
            {line !== undefined && <span className="ml-auto shrink-0 font-mono text-xs text-dp-text-3">{t.atLine(line)}</span>}
          </Command.Item>
        );
      })}
    </Command.Group>
  );
}
