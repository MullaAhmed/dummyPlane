import type { ReactNode } from "react";
import { useStore } from "zustand";
import { Canvas } from "@/canvas/Canvas";
import { chatClientStore } from "@/chat/client/ChatClientWorkspace";
import { CHAT_VIEW } from "@/chat/client/switch";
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
 * Under a tab that is no canvas (Code, Memory, Settings, an output's) the last one shown stays, laid out but not drawn:
 * coming back rebuilds nothing. What that means for the rest of the app is `Canvas`'s `covered`.
 */
export function CanvasLayer({ chatOpen, fallback }: Props) {
  const framed = useFramedChat();
  const shownId = useWorkspaces((s) => (isCanvas(s.workspaces.find((w) => w.id === s.activeId)) ? s.activeId : null));
  const keptId = useWorkspaces((s) => s.lastCanvasId);
  const covered = shownId === null;
  const canvasId = shownId ?? keptId;
  if (canvasId === null) return null;
  return (
    <ErrorBoundary key={canvasId} scope="canvas" fallback={fallback}>
      <div inert={covered} className={cn("absolute inset-0", covered && "[content-visibility:hidden]")}>
        {/* Unseen under the chat view, which is glass and narrower than the window; still there for what goes to an agent. */}
        <div data-canvas-under="" inert={chatOpen && framed} className={cn("absolute inset-0", chatOpen && (framed ? "opacity-0 [content-visibility:hidden]" : "opacity-0"))}>
          {/* For the rest of the app it stays the canvas on screen there. */}
          <Canvas workspaceId={canvasId} covered={covered} />
        </div>
      </div>
    </ErrorBoundary>
  );
}

/**
 * Whether the framed chat client covers the canvas, which is then not drawn at all: under opacity it still was, for about
 * 55 MB of GPU memory (measured 2026-12-25). The app's own chat view, its stand-in when no client was built, needs the
 * canvas to take the keyboard: it closes by that (`ChatWorkspace`), and what is not drawn takes none.
 */
function useFramedChat(): boolean {
  return useStore(chatClientStore, (s) => CHAT_VIEW === "client" && s.page !== "off");
}
