import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ParseResult } from "@openuidev/react-lang";
import { Copy, Maximize2, X } from "lucide-react";
import { toast } from "sonner";
import { toastError } from "@/lib/errorToast";
import { removeNode } from "@/agents/terminals";
import { useCanvas } from "@/canvas/canvasStore";
import { useEntrance } from "@/canvas/entranceSignal";
import { nodeLink } from "@/canvas/nodeElement";
import { useInFoldedGroup } from "@/nodes/foldedGroup";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { formatClock } from "@/i18n/format";
import { useMessages } from "@/i18n";
import { notify } from "@/mission/events";
import { oneLine } from "@/mission/mission";
import { HeaderButton, HeaderMenu, NodeHeader, NodeHeaderEnd, NodeTitle } from "@/nodes/terminal/NodeHeader";
import { MissingNode } from "@/nodes/terminal/MissingNode";
import { frameStyle, NODE_FRAME } from "@/nodes/terminal/frame";
import { GeneratedText } from "@/openui/GeneratedText";
import { looksLikeOpenUI } from "@/openui/detect";
import type { OutputActions } from "@/openui/actions";
import { sameVerdict, verdictOf, type Verdict } from "@/openui/verdict";
import { cn } from "@/lib/utils";
import { nodeNameOf, terminalOf, useNodes } from "@/store/nodes";
import { isRunning } from "@/store/terminalStatus";
import { fadeStyle, useEdges, useFitHeight } from "./fitHeight";
import { outputMessages } from "./messages";
import { VerdictMark } from "./VerdictMark";

function copy(text: string | Promise<string>, done: string, failed: string) {
  void Promise.resolve(text)
    .then((value) => navigator.clipboard.writeText(value))
    .then(
      () => toast(done),
      (error: unknown) => toastError(failed, { error }),
    );
}

/** The output as Markdown text; OpenUI's parser loads on demand. */
const asText = (ui: string) => import("@/openui/plainTextKit").then((m) => m.programAsText(ui));

/**
 * What an agent showed with show_output: its OpenUI Lang drawn with
 * dummyPlane's library, read-only. The same header as a terminal's (its name
 * over a line, its buttons, the ⋯ menu); its body scrolls; a Button in it
 * types its message into the agent that showed it, on a click.
 */
export function OutputNode({ nodeId }: { nodeId: string }) {
  const t = useMessages(outputMessages);
  const record = useNodes((s) => s.nodes[nodeId]);
  const payload = record?.kind === "output" ? record.payload : undefined;
  const sourceId = payload?.source ?? "";
  const sourceName = useNodes((s) => (terminalOf(s.nodes[sourceId]) ? nodeNameOf(s.nodes[sourceId]) || "the agent" : ""));
  const selected = useCanvas((s) => s.view.selectedIds.includes(nodeId));
  // An output an agent made comes in once (canvas/entranceSignal.ts), as a go-ahead's nodes do.
  const entering = useEntrance(nodeId);
  // In its agent's group (@/agents/placeBeside), a folded group hides it with its members.
  const hidden = useInFoldedGroup(nodeId);
  const [source, setSource] = useState(false);
  const [enlarged, setEnlarged] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  // What the output is, as tall as it needs: the node follows it (`./fitHeight.ts`), and the body fades where it is cut.
  const inner = useRef<HTMLDivElement>(null);
  const title = payload?.title || t.untitled;
  /**
   * What the program's first Callout says, read when the kit has parsed it (it loads on demand, so the header is as it was until
   * then, and for Markdown, which has no verdict). Kept with the text it was read from: an output updated in place shows no
   * verdict of the last one while the new is read.
   */
  const ui = payload?.ui ?? "";
  const [read, setRead] = useState<{ ui: string; verdict: Verdict | null } | null>(null);
  const onParseResult = useCallback(
    (result: ParseResult | null) => {
      const verdict = verdictOf(result);
      setRead((was) => (was && was.ui === ui && sameVerdict(was.verdict, verdict) ? was : { ui, verdict }));
    },
    [ui],
  );
  const verdict = read?.ui === ui ? read.verdict : null;
  // A program of the kit loads on demand, and shows its source until it has: fit the node to the output, not to that.
  const settled = source || !looksLikeOpenUI(ui) || read?.ui === ui;
  useFitHeight(nodeId, inner, !hidden && payload?.autoHeight !== undefined && settled);
  const edges = useEdges(body, inner, payload !== undefined && !hidden);

  // The wheel scrolls the output, not the canvas; Ctrl+wheel still zooms (Excalidraw listens below React's root).
  useEffect(() => {
    const element = body.current;
    if (!element) return;
    const listener = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) event.stopPropagation();
    };
    element.addEventListener("wheel", listener);
    return () => element.removeEventListener("wheel", listener);
  }, [payload !== undefined]);

  const actions = useMemo<OutputActions>(
    () =>
      sourceName
        ? {
            send: (message, label) => {
              if (!isRunning(sourceId)) {
                toast(t.notSent(sourceName));
                return false;
              }
              notify(sourceId, `The user clicked “${oneLine(label)}” in your output “${oneLine(title)}”: ${oneLine(message)}`);
              toast(t.sent(label, sourceName));
              return true;
            },
            scope: nodeId,
          }
        : {},
    [sourceId, sourceName, title, t, nodeId],
  );

  if (hidden) return null;
  if (!payload) return <MissingNode text={t.missing} />;
  const from = sourceName ? t.from(sourceName) : t.fromGone;
  // The verdict's head, and who showed it after it, whole: the head gives way, the name never does. The tooltip says the full words.
  const line = verdict ? verdict.head : from;
  const tail = verdict ? t.fromTail(from) : undefined;
  const fullVerdict = verdict && verdict.text !== verdict.head ? verdict.text : "";
  const updated = payload.updatedAt ? t.updated(formatClock(payload.updatedAt, Date.now())) : "";

  return (
    <div
      data-output={nodeId}
      className={cn(NODE_FRAME, "bg-dp-surface text-dp-text", entering !== null && "dp-enter")}
      style={entering !== null ? { ...frameStyle(selected, false), animationDelay: `${entering}ms` } : frameStyle(selected, false)}
    >
      <NodeHeader>
        <VerdictMark tone={verdict?.tone ?? null} />
        <NodeTitle name={<span className="min-w-0 truncate text-(length:--text-ui) font-medium text-dp-text">{title}</span>} line={line} tail={tail} detail={[fullVerdict, title, updated].filter(Boolean).join("\n")} />
        <NodeHeaderEnd>
          <HeaderButton label={t.enlarge} onClick={() => setEnlarged(true)}>
            <Maximize2 />
          </HeaderButton>
          <HeaderButton label={t.copy} onClick={() => copy(asText(payload.ui), t.copied, t.copyFailed)}>
            <Copy />
          </HeaderButton>
          <HeaderMenu label={t.more}>
            <DropdownMenuItem onSelect={() => setSource((v) => !v)}>{source ? t.showOutput : t.showSource}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => copy(payload.ui, t.copied, t.copyFailed)}>{t.copySource}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => copy(nodeLink("output", nodeId), t.linkCopied, t.copyFailed)}>{t.copyLink}</DropdownMenuItem>
          </HeaderMenu>
          <HeaderButton label={t.close} onClick={() => removeNode(nodeId)}>
            <X />
          </HeaderButton>
        </NodeHeaderEnd>
      </NodeHeader>
      {/* A native scroller: on the zoomed canvas, a ScrollArea's thumb drag would misread the pointer. */}
      <div ref={body} className="min-h-0 flex-1 overflow-auto p-4 select-text" style={fadeStyle(edges)}>
        <div ref={inner}>
          <GeneratedText text={payload.ui} actions={actions} source={source} title={payload.title} onParseResult={onParseResult} />
        </div>
      </div>
      {/* The same output, large: the node is as wide as a column, and an answer with a chart and a table is better read at 960. */}
      <Dialog open={enlarged} onOpenChange={setEnlarged}>
        {/* The dialog takes the keyboard itself: the first control of an output (a sortable header) would open with a focus ring on it. */}
        <DialogContent
          className="sm:max-w-[960px]"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
        >
          <DialogHeader>
            <DialogTitle className="truncate text-sm font-medium">{title}</DialogTitle>
            <DialogDescription className="sr-only">{from}</DialogDescription>
          </DialogHeader>
          <div className="max-h-[calc(100dvh-10rem)] overflow-auto select-text">
            <GeneratedText text={payload.ui} actions={actions} source={source} title={payload.title} />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
