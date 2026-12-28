import { lazy, memo, Suspense, useEffect, useRef, type CSSProperties } from "react";
import { useStore } from "zustand";
import type { NonDeleted, ExcalidrawEmbeddableElement } from "@excalidraw/excalidraw/element/types";
import { useCanvas } from "@/canvas/canvasStore";
import { nodeKindOf } from "@/canvas/nodeElement";
import { keepOutOfTabOrder } from "@/canvas/tabStops";
import { DropVeil } from "@/components/DropVeil";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { CrashNotice } from "@/shell/CrashNotice";
import { chromeZoom } from "./chromeZoom";
import { FarCard, hasFarCard } from "./far/FarCard";
import { farStore } from "./far/farZoom";
import { FileNode } from "./file/FileNode";
import { KanbanNode } from "./kanban/KanbanNode";
import { NoteNode } from "./note/NoteNode";
import { FleetNode } from "./fleet/FleetNode";
import { OutputNode } from "./output/OutputNode";
import { SubagentNode } from "./subagent/SubagentNode";
import { TerminalNode } from "./terminal/TerminalNode";
import { useMessages } from "@/i18n";
import { nodeNameOf, terminalOf, useNodes } from "@/store/nodes";
import { spawnedTask } from "@/agents/taskSummary";
import type { NodeRecord } from "@/store/nodes";
import { nodesMessages } from "./messages";
import { isNodeHidden } from "@/canvas/groups";

// Loaded on its own: most canvases hold no browser.
const BrowserNode = lazy(() => import("./browser/BrowserNode"));

/**
 * Renders the dummyPlane node behind an Excalidraw embeddable, chosen by its kind.
 * A render error stays in the node's frame; its process keeps running. The
 * node's id is on a wrapper that draws no box (`contents`): the node a press on
 * its controls activates (canvas/liveControls.ts), whatever its kind.
 */
export const NodeHost = memo(function NodeHost({ element }: { element: NonDeleted<ExcalidrawEmbeddableElement> }) {
  const box = useRef<HTMLDivElement>(null);
  // Only the active node is in the Tab order: the others' buttons and fields came ahead of the rails (tabStops.ts).
  const active = useCanvas((s) => s.activeNode === element.id);
  // It lies over another node: it takes the pointer from it (canvas/topmost.ts). The active one does by itself.
  const covers = useCanvas((s) => s.activeNode !== element.id && element.id in s.over);
  // The zoom the chrome counter-scales by (`dp-chrome-text`): the wrapper draws no box, its children inherit the property.
  const zoom = useCanvas((s) => chromeZoom(s.view.zoom));
  // Seen from afar, a terminal or a Fleet is its card, drawn over it; the node under it stays as it is (nodes/far).
  const far = useStore(farStore, (s) => s.far);
  const hidden = useCanvas((s) => isNodeHidden(s.frames, element.id));
  const carded = useNodes((s) => hasFarCard(s.nodes[element.id]));
  const covered = far && !hidden && carded;
  // Nor the active one under its card: Tab would step through controls nobody sees.
  const reachable = active && !covered;
  useEffect(() => (box.current && !reachable ? keepOutOfTabOrder(box.current) : undefined), [reachable]);
  // Whose "Close" and "Stop" these are, to a screen reader: an agent's node is a group named with it and its task.
  const label = useNodes((s) => agentLabel(s.nodes[element.id]));
  return (
    <div ref={box} role={label ? "group" : undefined} aria-label={label || undefined} data-node-id={element.id} data-covered={covered ? "" : undefined} data-covers={covers ? "" : undefined} className="contents" style={{ "--dp-zoom": zoom } as CSSProperties}>
      <ErrorBoundary scope="node" fallback={(error, retry) => <CrashNotice error={error} retry={retry} compact />}>
        <NodeOfKind element={element} />
        {covered && <FarCard nodeId={element.id} />}
      </ErrorBoundary>
      <DropVeil scope={box} />
    </div>
  );
}, (prev, next) => prev.element.id === next.element.id);

function agentLabel(record: NodeRecord | undefined): string {
  const session = terminalOf(record);
  if (!session) return nodeNameOf(record);
  return [session.name || session.title, spawnedTask(session)?.line].filter(Boolean).join(": ");
}

/** Memoized: the wrapper above is drawn again at each step of a zoom, and the node itself has nothing new to draw. */
const NodeOfKind = memo(function NodeOfKind({ element }: { element: NonDeleted<ExcalidrawEmbeddableElement> }) {
  const t = useMessages(nodesMessages);
  // A folded group keeps its terminals off the screen; their processes and screens go on.
  // Nor one folded in its family's strip, which shows its name or its card (canvas/overlay/FinishedStrips.tsx).
  const hidden = useCanvas((s) => isNodeHidden(s.frames, element.id));
  if (hidden) return null;
  switch (nodeKindOf(element)) {
    case "terminal":
      return <TerminalNode nodeId={element.id} />;
    case "kanban":
      return <KanbanNode nodeId={element.id} />;
    case "note":
      return <NoteNode nodeId={element.id} />;
    case "fleet":
      return <FleetNode nodeId={element.id} />;
    case "file":
      return <FileNode nodeId={element.id} />;
    case "subagent":
      return <SubagentNode nodeId={element.id} />;
    case "output":
      return <OutputNode nodeId={element.id} />;
    case "browser":
      return (
        <Suspense fallback={<div className="h-full rounded-xl border border-dp-line bg-dp-surface" />}>
          <BrowserNode nodeId={element.id} />
        </Suspense>
      );
    default:
      return <div className="grid h-full place-items-center rounded-md border border-dp-line bg-dp-surface text-dp-text-2">{t.unknownNode}</div>;
  }
});
