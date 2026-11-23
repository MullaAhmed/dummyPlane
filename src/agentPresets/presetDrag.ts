import { launchPresetAt } from "./launchPreset";

/*
 * A preset dragged from the Presets panel onto the canvas starts an agent where it is dropped. Like a Kanban card
 * (`kanban/dropOnTerminal.ts`): its own type in the drag, listeners on the window that hear it first, so Excalidraw
 * never takes it (it would make a text of it), and the last dragover's point, WebView2 reporting some drops at 0,0.
 */

export const PRESET_DRAG_MIME = "application/x-dummyplane-agent-preset";

let dragging: string | null = null;
const takenListeners = new Set<() => void>();
let lastPoint: { x: number; y: number } | null = null;
let tracking = false;

/**
 * Runs `listener` the moment a drop on the canvas takes a preset, before the agent it starts has arrived (the Presets
 * pop-up goes then), until the stop it returns is called.
 */
export function onPresetDropTaken(listener: () => void): () => void {
  takenListeners.add(listener);
  return () => void takenListeners.delete(listener);
}

/** A drag that carries one of our presets: a file from the OS, a tab or a card is none of ours. */
const carriesPreset = (event: DragEvent) => dragging !== null && !!event.dataTransfer?.types.includes(PRESET_DRAG_MIME);

/** Over the canvas itself: not the panel it came from, a rail, a bar or a work window, which all stand outside it. */
const overCanvas = (event: Event) => event.target instanceof Element && event.target.closest(".excalidraw") !== null;

function track() {
  if (tracking || typeof window === "undefined") return;
  tracking = true;
  window.addEventListener(
    "dragover",
    (event) => {
      if (!carriesPreset(event)) return;
      lastPoint = { x: event.clientX, y: event.clientY };
      if (!overCanvas(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    },
    true,
  );
  window.addEventListener(
    "drop",
    (event) => {
      if (!carriesPreset(event) || !overCanvas(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const presetId = dragging!;
      const point = event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : (lastPoint ?? undefined);
      endPresetDrag();
      takenListeners.forEach((listener) => listener());
      void launchPresetAt(presetId, point);
    },
    true,
  );
}

/** A row's dragstart: the drag carries the preset, and the window listens for where it lands. */
export function startPresetDrag(event: React.DragEvent, presetId: string, name: string) {
  track();
  dragging = presetId;
  lastPoint = null;
  event.dataTransfer.effectAllowed = "copy";
  event.dataTransfer.setData(PRESET_DRAG_MIME, presetId);
  event.dataTransfer.setData("text/plain", name);
}

/** Every dragend, whatever became of it: nothing of the gesture stays armed. */
export function endPresetDrag() {
  dragging = null;
  lastPoint = null;
}
