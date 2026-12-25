import type { ReactNode } from "react";
import { Canvas } from "@/canvas/Canvas";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { cn } from "@/lib/utils";
import { isCanvas, useWorkspaces } from "@/store/workspaces";

interface Props {
  /** The chat view stands over the canvas. */
  chatOpen: boolean;
  fallback: (error: Error, retry: () => void) => ReactNode;
}

/**
 * The canvas of the project, under everything else of its view: one Excalidraw per canvas tab, made anew for another one.
 */
export function CanvasLayer({ chatOpen, fallback }: Props) {
  const shownId = useWorkspaces((s) => (isCanvas(s.workspaces.find((w) => w.id === s.activeId)) ? s.activeId : null));
  const canvasId = shownId;
  if (canvasId === null) return null;
  return (
    <ErrorBoundary key={canvasId} scope="canvas" fallback={fallback}>
      <div className="absolute inset-0">
        {/* Unseen under the chat view, which is glass and narrower than the window; still there for what goes to an agent. */}
        <div className={cn("absolute inset-0", chatOpen && "opacity-0")}>
          {/* For the rest of the app it stays the canvas on screen there. */}
          <Canvas workspaceId={canvasId} />
        </div>
      </div>
    </ErrorBoundary>
  );
}
