import { useCallback, useMemo, useState } from "react";
import type { ParseResult } from "@openuidev/react-lang";
import { toast } from "sonner";
import { nodeLink } from "@/canvas/nodeElement";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useMessages } from "@/i18n";
import { formatClock } from "@/i18n/format";
import { toastError } from "@/lib/errorToast";
import { notify } from "@/mission/events";
import { oneLine } from "@/mission/mission";
import type { OutputActions } from "@/openui/actions";
import { sameVerdict, verdictOf, type Verdict } from "@/openui/verdict";
import { nodeNameOf, nodesStore, terminalOf, useNodes } from "@/store/nodes";
import { isRunning } from "@/store/terminalStatus";
import { outputMessages } from "./messages";
import { OUTPUT_ZOOM_DEFAULT, readZoom } from "./zoom";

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

/** Output `nodeId`: what it shows, its title, who showed it and when, and what its Buttons do (send their message to that agent, while it runs). */
export function useOutput(nodeId: string) {
  const t = useMessages(outputMessages);
  const record = useNodes((s) => s.nodes[nodeId]);
  const payload = record?.kind === "output" ? record.payload : undefined;
  const sourceId = payload?.source ?? "";
  const sourceName = useNodes((s) => (terminalOf(s.nodes[sourceId]) ? nodeNameOf(s.nodes[sourceId]) || "the agent" : ""));
  const title = payload?.title || t.untitled;
  const actions = useMemo<OutputActions>(
    () =>
      sourceName
        ? {
            send: (message, label) => {
              if (!isRunning(sourceId)) {
                toast.warning(t.notSent, { description: t.notSentNext(sourceName) });
                return false;
              }
              notify(sourceId, `The user clicked “${oneLine(label)}” in your output “${oneLine(title)}”: ${oneLine(message)}`);
              toast.success(t.sent(sourceName), { description: oneLine(label) });
              return true;
            },
            scope: nodeId,
          }
        : {},
    [sourceId, sourceName, title, t, nodeId],
  );
  // 100 % is kept as nothing (`readZoom`): an output nobody zoomed has no `zoom`.
  const zoom = payload?.zoom ?? OUTPUT_ZOOM_DEFAULT;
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
  return {
    payload,
    zoom,
    setZoom,
    getZoom,
    workspaceId: record?.workspaceId,
    title,
    from: sourceName ? t.from(sourceName) : t.fromGone,
    updated: payload?.updatedAt ? t.updated(formatClock(payload.updatedAt, Date.now())) : "",
    actions,
    copyText: () => payload && copy(asText(payload.ui), t.copied, t.copyFailed),
  };
}

/**
 * What the first Callout of program `ui` says, read when the kit has parsed it (it loads on demand, so the header is as it was until
 * then, and for Markdown, which has no verdict). Kept with the text it was read from: an output updated in place shows no
 * verdict of the last one while the new is read. `parsed`: the kit has read this very text.
 */
export function useVerdict(ui: string) {
  const [read, setRead] = useState<{ ui: string; verdict: Verdict | null } | null>(null);
  const onParseResult = useCallback(
    (result: ParseResult | null) => {
      const verdict = verdictOf(result);
      setRead((was) => (was && was.ui === ui && sameVerdict(was.verdict, verdict) ? was : { ui, verdict }));
    },
    [ui],
  );
  const parsed = read?.ui === ui;
  return { verdict: parsed ? read.verdict : null, parsed, onParseResult };
}

/** The rows of an output's ⋯ menu: its source shown or copied, its link for an agent. */
export function OutputMenuRows({ nodeId, ui, source, onSource }: { nodeId: string; ui: string; source: boolean; onSource: (shown: boolean) => void }) {
  const t = useMessages(outputMessages);
  return (
    <>
      <DropdownMenuItem onSelect={() => onSource(!source)}>{source ? t.showOutput : t.showSource}</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => copy(ui, t.copied, t.copyFailed)}>{t.copySource}</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => copy(nodeLink("output", nodeId), t.linkCopied, t.copyFailed, t.linkCopiedNext)}>{t.copyLink}</DropdownMenuItem>
    </>
  );
}
