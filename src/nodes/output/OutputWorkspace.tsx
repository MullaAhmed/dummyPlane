import { useEffect, useRef, useState } from "react";
import { Copy, Locate } from "lucide-react";
import { goToNode } from "@/commands/goToRun";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { HeaderButton, HeaderMenu } from "@/nodes/terminal/NodeHeader";
import { GeneratedText } from "@/openui/GeneratedText";
import { LANE_TOP } from "@/shell/layout";
import { useWorkWindowPlace } from "@/shell/lane";
import { outputMessages } from "./messages";
import { OutputMenuRows, useOutput } from "./useOutput";
import { useVerdict } from "./useVerdict";
import { VerdictMark } from "./VerdictMark";
import { useZoomWheel, ZoomBox, ZoomControl } from "./ZoomControl";

const ALWAYS = () => true;

/**
 * An output shown large, in a tab of its own (`./outputTabs.ts`): the same output as its node, live, on a page that stands
 * as Settings and Memory do, in a centred column of 1,200 px (measured on seventeen real outputs: every table stands as
 * columns there, on one line or two). Its head names it and who showed it, and goes back to it on its canvas. It closes
 * from the tab strip, as every tab does.
 */
export function OutputWorkspace({ nodeId }: { nodeId: string }) {
  const t = useMessages(outputMessages);
  const place = useWorkWindowPlace();
  const { payload, workspaceId, title, from, updated, actions, copyText, zoom, setZoom, getZoom } = useOutput(nodeId);
  const [source, setSource] = useState(false);
  const { verdict, onParseResult } = useVerdict(payload?.ui ?? "");
  const page = useRef<HTMLDivElement>(null);
  // In its tab Ctrl+wheel over the page always zooms the content: there is no canvas to give it to.
  useZoomWheel(page, getZoom, setZoom, ALWAYS);

  // Opened from its node, which went with the canvas: the page takes the keyboard, so the arrows scroll it. A tab that was pressed keeps it.
  useEffect(() => {
    if (!document.activeElement || document.activeElement === document.body) page.current?.focus({ preventScroll: true });
  }, [nodeId]);

  return (
    <div data-output-workspace={nodeId} className="absolute inset-0 flex pb-3 pl-3 text-dp-text" style={{ paddingTop: LANE_TOP, paddingRight: place.right }}>
      <section aria-label={title} className="dp-glass-strong dp-page flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl">
        {!payload ? (
          <EmptyState place="pane">{t.missing}</EmptyState>
        ) : (
          <>
            <header className="flex h-10 shrink-0 items-center gap-2 border-b border-dp-line px-3">
              <VerdictMark tone={verdict?.tone ?? null} />
              <h2 className="min-w-0 truncate text-sm font-medium">{title}</h2>
              <span className="min-w-0 shrink-[9999] truncate text-xs text-dp-text-2">{[from, updated].filter(Boolean).join(" · ")}</span>
              <div className="ml-auto flex shrink-0 items-center gap-1">
                <ZoomControl zoom={zoom} onZoom={setZoom} />
                <Button type="button" variant="ghost" size="sm" onClick={() => workspaceId && goToNode(workspaceId, nodeId, title)}>
                  <Locate />
                  {t.showOnCanvas}
                </Button>
                <HeaderButton label={t.copy} onClick={copyText}>
                  <Copy />
                </HeaderButton>
                <HeaderMenu label={t.more}>
                  <OutputMenuRows nodeId={nodeId} ui={payload.ui} source={source} onSource={setSource} />
                </HeaderMenu>
              </div>
            </header>
            <div ref={page} tabIndex={-1} data-output-page className="min-h-0 flex-1 overflow-auto p-6 outline-none select-text">
              <div className="mx-auto max-w-[1200px]">
                <ZoomBox zoom={zoom}>
                  <GeneratedText text={payload.ui} actions={actions} source={source} title={payload.title} onParseResult={onParseResult} />
                </ZoomBox>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
