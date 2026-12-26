import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Circle, Eraser, Group, Hand, Minus, MousePointer2, Palette, PenLine, Pencil, Redo2, Square, Trash2, Type, Undo2, Ungroup, X, type LucideIcon } from "lucide-react";
import { useStore } from "zustand";
import { canGroup, groupingOf } from "@/agents/selectionGroup";
import { useTheme } from "@/app/theme";
import { canvasStore, useCanvas } from "@/canvas/canvasStore";
import { restyleSelection } from "@/canvas/drawnSelection";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { IconButton, ToolButton } from "@/shell/buttons";
import { shellMessages } from "@/shell/messages";
import { PEN_COLORS } from "@/theme/penColors";
import { displayColorFor } from "@/theme/sceneColors";
import { editNoticeStore, makeEdit, noticeEdit } from "./edits";
import { setEditing, useEditing } from "./editing";
import { followerMessages } from "./messages";
import { mirrorStore } from "./mirror";

const t = followerMessages.edits;

const TOOLS = [
  ["selection", MousePointer2],
  ["hand", Hand],
  ["rectangle", Square],
  ["ellipse", Circle],
  ["arrow", ArrowUpRight],
  ["line", Minus],
  ["freedraw", PenLine],
  ["text", Type],
  ["eraser", Eraser],
] as const satisfies readonly (readonly [keyof typeof t.tools, LucideIcon])[];

/** Excalidraw has no undo to call: its keys, pressed on its own container. Its history holds this browser's changes alone. */
const press = (key: "z" | "y") => document.querySelector<HTMLElement>(".excalidraw.excalidraw-container, .excalidraw")?.dispatchEvent(new KeyboardEvent("keydown", { key, code: key === "z" ? "KeyZ" : "KeyY", ctrlKey: true, bubbles: true, cancelable: true }));

/** The switch between looking at a canvas and editing it, beside the zoom. */
export function EditSwitch() {
  const on = useEditing();
  return (
    <Button size="sm" variant="ghost" aria-pressed={on} onClick={() => setEditing(!on)} aria-label={on ? t.off : t.on} className={cn("dp-glass-strong h-8 gap-1.5 rounded-lg px-2.5 text-(length:--text-ui) font-normal text-dp-text-2 hover:text-dp-text", on && "text-dp-text")}>
      {on ? <X aria-hidden /> : <Pencil aria-hidden />}
      {on ? t.off : t.bar}
    </Button>
  );
}

/** What a canvas is edited with, and what goes with what is selected. */
export function EditBar({ canvasId, onDelete }: { canvasId: string; onDelete: () => void }) {
  const on = useEditing();
  const tool = useCanvas((s) => s.view.tool);
  const selected = useCanvas((s) => s.view.selectedIds);
  const frame = useCanvas((s) => (selected.length === 1 ? s.frames.find((one) => one.id === selected[0] && one.group) : undefined));
  if (!on) return null;
  const api = canvasStore.getState().api;
  const grouping = selected.length > 1 && api ? groupingOf(api.getSceneElements(), selected) : null;
  const at = () => {
    const { run, seq } = mirrorStore.getState().canvases[canvasId] ?? { run: null, seq: 0 };
    return run === null ? null : { canvasId, run, seq };
  };
  const group = () => {
    const from = at();
    if (!from) return;
    void makeEdit("group", { ...from, ids: selected }).then((done) => {
      if (done?.made) canvasStore.getState().api?.updateScene({ appState: { selectedElementIds: { [done.made]: true }, selectedGroupIds: {} } });
    });
  };
  const ungroup = () => {
    const from = at();
    if (from && frame) void makeEdit("ungroup", { ...from, groupId: frame.id });
  };
  return (
    <div role="toolbar" aria-label={t.on} data-edit-bar="" className="dp-float dp-glass-strong pointer-events-auto flex items-center gap-0.5 rounded-full p-1">
      {TOOLS.map(([name, Icon]) => (
        <ToolButton key={name} toggle hintSide="top" label={t.tools[name]} active={tool === name} onClick={() => api?.setActiveTool({ type: name })}>
          <Icon />
        </ToolButton>
      ))}
      <Colour />
      <Rule />
      <ToolButton hintSide="top" label={t.undo} onClick={() => press("z")}>
        <Undo2 />
      </ToolButton>
      <ToolButton hintSide="top" label={t.redo} onClick={() => press("y")}>
        <Redo2 />
      </ToolButton>
      {selected.length > 0 && <Rule />}
      {grouping && !grouping.blocked && canGroup(grouping) && (
        <ToolButton hintSide="top" label={t.group} onClick={group}>
          <Group />
        </ToolButton>
      )}
      {frame && (
        <>
          <GroupName key={`${frame.id}:${frame.name}`} name={frame.name} onName={(name) => {
            const from = at();
            if (from) void makeEdit("nameGroup", { ...from, groupId: frame.id, name, was: frame.name });
          }} />
          <ToolButton hintSide="top" label={t.ungroup} onClick={ungroup}>
            <Ungroup />
          </ToolButton>
        </>
      )}
      {selected.length > 0 && (
        <ToolButton hintSide="top" label={t.delete} onClick={onDelete}>
          <Trash2 />
        </ToolButton>
      )}
    </div>
  );
}

const Rule = () => <span aria-hidden className="mx-1 h-4.5 w-px shrink-0 bg-dp-line" />;

function GroupName({ name, onName }: { name: string; onName: (name: string) => void }) {
  const [draft, setDraft] = useState(name);
  const keep = () => {
    if (draft.trim() && draft.trim() !== name) onName(draft.trim());
    else setDraft(name);
  };
  return (
    <Input
      aria-label={t.groupName}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={keep}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") setDraft(name);
      }}
      className="h-7 w-36 px-2 text-(length:--text-ui) md:text-(length:--text-ui)"
    />
  );
}

/** The ink of what is drawn next, and of the drawings selected. */
function Colour() {
  const names = useMessages(shellMessages).pen.colors;
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [color, setColor] = useState(PEN_COLORS[0].scene);
  const pick = (scene: string) => {
    const api = canvasStore.getState().api;
    if (!api) return;
    setColor(scene);
    setOpen(false);
    // What is selected and is a node or a wire keeps its look (`restyleSelection` takes drawings alone, `changesOf` drops a wire's).
    api.updateScene({ elements: restyleSelection(api.getSceneElementsIncludingDeleted(), api.getAppState().selectedElementIds, { strokeColor: scene }), appState: { currentItemStrokeColor: scene }, captureUpdate: "IMMEDIATELY" });
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <ToolButton hintSide="top" label={t.color}>
          <Palette style={{ color: displayColorFor(color, theme) }} />
        </ToolButton>
      </PopoverTrigger>
      <PopoverContent side="top" sideOffset={12} className="w-auto rounded-lg p-3">
        <ToggleGroup type="single" value={color} onValueChange={(scene) => pick(scene || color)} aria-label={t.color} spacing={2}>
          {PEN_COLORS.map(({ scene }, n) => (
            <ToggleGroupItem key={scene} value={scene} aria-label={names[n]} title={names[n]} variant="swatch" style={{ backgroundColor: displayColorFor(scene, theme) }} />
          ))}
        </ToggleGroup>
      </PopoverContent>
    </Popover>
  );
}

/** How long what was said of a change stays. */
const NOTICE_MS = 8_000;

/** What was said last of a change made here: why it was not taken, or what was deleted, which an Undo takes back. */
export function EditNotice() {
  const { text, undo, n } = useStore(editNoticeStore);
  const over = useRef(false);
  useEffect(() => {
    if (!text) return;
    const timer = setInterval(() => !over.current && noticeEdit(null), NOTICE_MS);
    return () => clearInterval(timer);
  }, [text, n]);
  if (!text) return null;
  return (
    <div
      key={n}
      role="status"
      onPointerEnter={() => (over.current = true)}
      onPointerLeave={() => (over.current = false)}
      className="dp-float dp-glass-strong pointer-events-auto flex max-w-[min(32rem,calc(100vw-1.5rem))] items-center gap-2 rounded-lg py-1.5 pr-1.5 pl-3 text-(length:--text-ui) leading-5"
    >
      <span className="min-w-0 break-words">{text}</span>
      {undo && (
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            noticeEdit(null);
            void makeEdit("undo", { edit: undo });
          }}
        >
          {t.undoDelete}
        </Button>
      )}
      <IconButton label={t.dismissNotice} hintSide="top" onClick={() => noticeEdit(null)} className="size-6 shrink-0">
        <X />
      </IconButton>
    </div>
  );
}
