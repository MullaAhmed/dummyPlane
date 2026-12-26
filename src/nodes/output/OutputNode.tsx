import { useCallback, useEffect, useRef, useState } from "react";
import { Copy, Maximize2, X } from "lucide-react";
import { removeNode } from "@/agents/terminals";
import { canvasStore, useCanvas } from "@/canvas/canvasStore";
import { useEntrance } from "@/canvas/entranceSignal";
import { useInFoldedGroup } from "@/nodes/foldedGroup";
import { useMessages } from "@/i18n";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { HeaderButton, HeaderMenu, NodeHeader, NodeHeaderEnd, WIDE_ONLY } from "@/nodes/terminal/NodeHeader";
import { MissingNode } from "@/nodes/terminal/MissingNode";
import { frameStyle, NODE_FRAME } from "@/nodes/terminal/frame";
import { GeneratedText } from "@/openui/GeneratedText";
import { looksLikeOpenUI } from "@/openui/detect";
import { cn } from "@/lib/utils";
import { fadeStyle, useEdges } from "@/lib/scrollEdges";
import { useFitHeight } from "./fitHeight";
import { outputMessages } from "./messages";
import { openOutputTab } from "./outputTabs";
import { OutputMenuRows, useOutput } from "./useOutput";
import { useVerdict } from "./useVerdict";
import { VerdictMark } from "./VerdictMark";
import { useZoomWheel, ZoomBox, ZoomControl } from "./ZoomControl";

/**
 * What an agent showed with show_output: its OpenUI Lang drawn with
 * dummyPlane's library, read-only. The same header row as a terminal's (its
 * buttons, the ⋯ menu), holding one line: the verdict's mark, the output's
 * title, and who showed it. Its body scrolls; a Button in it types its message
 * into the agent that showed it, on a click. Its first button shows it large, in a
 * tab of its own (./outputTabs.ts).
 *
 * The header is one line, never two. A second line under the title (the
 * verdict's words and the sender) did not fit the 36 px row once the chrome's
 * text grew against a zoomed-out canvas (17.5 px over 22 px at 60 %): both
 * lines were cut. And the verdict's words stood twice, there and in the body's
 * first Callout an inch below. The verdict is said once, in the body, where it
 * is the largest thing; the header keeps its mark (the tone, by its shape) and
 * its tooltip the words.
 */
export function OutputNode({ nodeId }: { nodeId: string }) {
  const t = useMessages(outputMessages);
  const { payload, title, from, updated, actions, copyText, zoom, setZoom, getZoom } = useOutput(nodeId);
  const selected = useCanvas((s) => s.view.selectedIds.includes(nodeId));
  // An output an agent made comes in once (canvas/entranceSignal.ts), as a go-ahead's nodes do.
  const entering = useEntrance(nodeId);
  // In its agent's group (@/agents/placeBeside), a folded group hides it with its members.
  const hidden = useInFoldedGroup(nodeId);
  const [source, setSource] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  // What the output is, as tall as it needs: the node follows it (`./fitHeight.ts`), and the body fades where it is cut.
  const inner = useRef<HTMLDivElement>(null);
  const ui = payload?.ui ?? "";
  const { verdict, parsed, onParseResult } = useVerdict(ui);
  // A program of the kit loads on demand, and shows its source until it has: fit the node to the output, not to that.
  const settled = source || !looksLikeOpenUI(ui) || parsed;
  useFitHeight(nodeId, inner, !hidden && payload?.autoHeight !== undefined && !payload.heightFixed && settled);
  const edges = useEdges(body, inner, payload !== undefined && !hidden);

  // Ctrl+wheel zooms the output's own content while it is the one being worked in: selected alone, or the active node (read as the wheel
  // turns). Over any other output it stays the canvas's, below.
  const takesWheel = useCallback(() => {
    const { view, activeNode } = canvasStore.getState();
    return activeNode === nodeId || (view.selectedIds.length === 1 && view.selectedIds[0] === nodeId);
  }, [nodeId]);
  useZoomWheel(body, getZoom, setZoom, takesWheel);

  // The wheel scrolls the output, not the canvas; Ctrl+wheel still zooms it (Excalidraw listens below React's root).
  useEffect(() => {
    const element = body.current;
    if (!element) return;
    const listener = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) event.stopPropagation();
    };
    element.addEventListener("wheel", listener);
    return () => element.removeEventListener("wheel", listener);
  }, [payload !== undefined]);

  if (hidden) return null;
  if (!payload) return <MissingNode text={t.missing} />;

  return (
    <div
      data-output={nodeId}
      className={cn(NODE_FRAME, "bg-dp-surface text-dp-text", entering !== null && "dp-enter")}
      style={entering !== null ? { ...frameStyle(selected, false), animationDelay: `${entering}ms` } : frameStyle(selected, false)}
    >
      <NodeHeader>
        <VerdictMark tone={verdict?.tone ?? null} />
        <Tooltip>
          <TooltipTrigger asChild>
            {/*
              A button, so the keyboard reaches the tooltip too; it does nothing on a press, so it is marked as a sub-agent's task line is
              (data-task-line: canvas/liveControls.ts and theme/excalidraw.css leave it a place to drag the node by). The sender gives way
              before the title does: it is in the tooltip.
            */}
            <button type="button" data-node-title data-task-line className="flex min-w-0 items-baseline gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70">
              <span data-output-title className="min-w-0 truncate dp-chrome-name font-medium text-dp-text">
                {title}
              </span>
              <span data-output-from className="min-w-0 shrink-[9999] truncate dp-chrome-text text-dp-text-2">
                {from}
              </span>
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom" align="start" sideOffset={6} className="max-w-sm flex-col items-start gap-1 whitespace-pre-line">
            <span className="font-medium">{title}</span>
            {verdict && <span>{verdict.text}</span>}
            <span>{[from, updated].filter(Boolean).join(" · ")}</span>
          </TooltipContent>
        </Tooltip>
        <NodeHeaderEnd>
          {/* From the node's header being 28rem wide, as a terminal's chips: a narrower node keeps the room for its title. */}
          <ZoomControl zoom={zoom} onZoom={setZoom} className={WIDE_ONLY} />
          <HeaderButton label={t.enlarge} onClick={() => openOutputTab(nodeId)}>
            <Maximize2 />
          </HeaderButton>
          <HeaderButton label={t.copy} onClick={copyText}>
            <Copy />
          </HeaderButton>
          <HeaderMenu label={t.more}>
            <OutputMenuRows nodeId={nodeId} ui={payload.ui} source={source} onSource={setSource} />
          </HeaderMenu>
          <HeaderButton label={t.close} onClick={() => removeNode(nodeId)}>
            <X />
          </HeaderButton>
        </NodeHeaderEnd>
      </NodeHeader>
      {/* A native scroller: on the zoomed canvas, a ScrollArea's thumb drag would misread the pointer. */}
      <div ref={body} data-output-body className="min-h-0 flex-1 overflow-auto p-4 select-text" style={fadeStyle(edges)}>
        {/* `inner` is never zoomed: the node's height follows it, in the node's own pixels (`ZoomBox`). */}
        <div ref={inner}>
          <ZoomBox zoom={zoom}>
            <GeneratedText text={payload.ui} actions={actions} source={source} title={payload.title} onParseResult={onParseResult} />
          </ZoomBox>
        </div>
      </div>
    </div>
  );
}
