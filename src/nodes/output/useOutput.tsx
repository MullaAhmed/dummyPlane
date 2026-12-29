import { useCallback, useMemo } from "react";
import { toast } from "sonner";
import { nodeLink } from "@/canvas/nodeElement";
import { ICONS } from "@/commands/icons";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import type { OutputActions } from "@/openui/actions";
import { nodeNameOf, nodesStore, terminalOf, useNodes } from "@/store/nodes";
import { outputMessages } from "./messages";
import { sendFromOutput, updatedWords } from "./send";
import { OUTPUT_ZOOM, OUTPUT_ZOOM_DEFAULT, readZoom, stepZoom } from "./zoom";

/*
 * What an output says of itself and does, wherever it is drawn: its node on the canvas (./OutputNode.tsx) and its tab
 * (./OutputWorkspace.tsx).
 */

function copy(text: string | Promise<string>, done: string, failed: string, description?: string) {
  void Promise.resolve(text)
    .then((value) => navigator.clipboard.writeText(value))
    .then(
      () => toast.success(done, { description }),
      (error: unknown) => toastError(failed, { error }),
    );
}

/** The output as Markdown text; OpenUI's parser loads on demand. */
const asText = (ui: string) => import("@/openui/plainTextKit").then((m) => m.programAsText(ui));

/**
 * The zoom of output `nodeId`'s content (`./zoom.ts`): what it is, how to set it, and how to read it as an event happens (a wheel's
 * two events of a frame come before the next render). 100 % is kept as nothing (`readZoom`): an output nobody zoomed has no `zoom`.
 */
export function useZoom(nodeId: string) {
  const zoom = useNodes((s) => {
    const record = s.nodes[nodeId];
    return record?.kind === "output" ? (record.payload.zoom ?? OUTPUT_ZOOM_DEFAULT) : OUTPUT_ZOOM_DEFAULT;
  });
  const setZoom = useCallback(
    (value: number) => {
      const next = readZoom(value);
      const now = nodesStore.getState().nodes[nodeId];
      if (now?.kind === "output" && now.payload.zoom !== next) nodesStore.getState().update(nodeId, { zoom: next });
    },
    [nodeId],
  );
  const getZoom = useCallback(() => {
    const now = nodesStore.getState().nodes[nodeId];
    return now?.kind === "output" ? (now.payload.zoom ?? OUTPUT_ZOOM_DEFAULT) : OUTPUT_ZOOM_DEFAULT;
  }, [nodeId]);
  return { zoom, setZoom, getZoom };
}

/** Output `nodeId`: what it shows, its title, who showed it and when, and what its Buttons do (send their message to that agent, while it runs). */
export function useOutput(nodeId: string) {
  const t = useMessages(outputMessages);
  const record = useNodes((s) => s.nodes[nodeId]);
  const payload = record?.kind === "output" ? record.payload : undefined;
  const sourceId = payload?.source ?? "";
  const sourceName = useNodes((s) => (terminalOf(s.nodes[sourceId]) ? nodeNameOf(s.nodes[sourceId]) || "the agent" : ""));
  const title = payload?.title || t.untitled;
  // While its agent is there: the message goes to it, on the person's click (`./send.ts`).
  const actions = useMemo<OutputActions>(() => (sourceName ? { send: (message, label) => sendFromOutput(nodeId, message, label), scope: nodeId } : {}), [sourceName, nodeId]);
  return {
    payload,
    ...useZoom(nodeId),
    workspaceId: record?.workspaceId,
    title,
    from: sourceName ? t.from(sourceName) : t.fromGone,
    updated: updatedWords(payload?.updatedAt),
    actions,
    copyText: () => payload && copy(asText(payload.ui), t.copied, t.copyFailed),
  };
}

/**
 * The rows of an output's ⋯ menu: its source shown or copied, its link for an agent, and its zoom. The header's "− 100% +"
 * hides in a node narrower than its header has room for (`WIDE_ONLY`), and a node left at 150% there would have no way back:
 * the rows are that way. A zoom row keeps the menu open, so a few presses are a few steps.
 */
export function OutputMenuRows({ nodeId, ui, source, onSource }: { nodeId: string; ui: string; source: boolean; onSource: (shown: boolean) => void }) {
  const t = useMessages(outputMessages);
  const { zoom, setZoom } = useZoom(nodeId);
  const keepOpen = (change: () => void) => (event: Event) => {
    event.preventDefault();
    change();
  };
  return (
    <>
      <DropdownMenuItem onSelect={() => onSource(!source)}>
        {source ? <ICONS.preview /> : <ICONS.showSource />}
        {source ? t.showOutput : t.showSource}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => copy(ui, t.copied, t.copyFailed)}>
        <ICONS.copy />
        {t.copySource}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => copy(nodeLink("output", nodeId), t.linkCopied, t.copyFailed, t.linkCopiedNext)}>
        <ICONS.copyLink />
        {t.copyLink}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem data-output-zoom-row="in" disabled={zoom >= OUTPUT_ZOOM.max} onSelect={keepOpen(() => setZoom(stepZoom(zoom, 1)))}>
        <ICONS.zoomIn />
        {t.zoomIn}
      </DropdownMenuItem>
      <DropdownMenuItem data-output-zoom-row="out" disabled={zoom <= OUTPUT_ZOOM.min} onSelect={keepOpen(() => setZoom(stepZoom(zoom, -1)))}>
        <ICONS.zoomOut />
        {t.zoomOut}
      </DropdownMenuItem>
      <DropdownMenuItem data-output-zoom-row="reset" disabled={zoom === OUTPUT_ZOOM_DEFAULT} onSelect={keepOpen(() => setZoom(OUTPUT_ZOOM_DEFAULT))}>
        <ICONS.toDefault />
        {t.zoomReset}
      </DropdownMenuItem>
    </>
  );
}
