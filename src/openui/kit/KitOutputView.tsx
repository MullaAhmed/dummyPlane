import { TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { OutputActionsProvider } from "../actions";
import type { GeneratedTextProps } from "../GeneratedText";
import { ImageRevision } from "../imageCache";
import { openuiMessages } from "../messages";
import { Markdown, Source } from "../plainParts";
import { readLegacy } from "../legacy/check";
import { toKit } from "../legacy/toKit";
import { programLibrary } from "../legacy/version";
import { readKit } from "./check";
import { KitView } from "./KitView";

/**
 * What `GeneratedText` loads for OpenUI Lang: the kit's Renderer, in the app's
 * look (cards D1a and D1b of the output-nodes plan). An
 * old program is read in the kit's components first (`../legacy/toKit.ts`), so
 * one renderer and one look serve what was stored before and what is written
 * now. A text that does not parse to a root reads as Markdown; a program with
 * errors shows what parsed, says that some did not, and keeps the text the
 * agent wrote a click away ("Show source"); a crash while drawing it falls back
 * to Markdown.
 */
export default function KitOutputView(props: GeneratedTextProps) {
  const { text, isStreaming = false, actions, compact = false, className, title, onParseResult } = props;
  const t = useMessages(openuiMessages);
  const old = useMemo(() => programLibrary(text) === "v1", [text]);
  const shown = useMemo(() => (old ? toKit(text, { title }) : text), [old, text, title]);
  // What did not parse is judged where it was written: an old program's errors are the old library's, lost in the translation.
  const parsed = useMemo(() => (old ? readLegacy(text) : readKit(text)), [old, text]);
  const [open, setOpen] = useState(false);
  if (!parsed || (old && !readKit(shown))) return <Markdown text={text} compact={compact} className={className} />;
  // While it streams, a name not yet defined is only not written yet.
  const broken = parsed.meta.errors.some((error) => (error as { severity?: string }).severity !== "warning") || (!isStreaming && parsed.meta.unresolved.length > 0);
  return (
    <OutputActionsProvider value={actions ?? {}}>
      <div className={cn("flex min-w-0 flex-col gap-2", className)}>
        <ErrorBoundary scope="generated text" fallback={() => <Markdown text={text} compact={compact} />}>
          {/* An image is read again when the output changes, never for each chunk of one streaming. */}
          <ImageRevision.Provider value={isStreaming ? "" : text}>
            <KitView text={shown} isStreaming={isStreaming} compact={compact} onParseResult={onParseResult} />
          </ImageRevision.Provider>
        </ErrorBoundary>
        {broken && !isStreaming && (
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-dp-text-2">
            <TriangleAlert aria-hidden className="size-3.5 shrink-0 text-dp-wait" />
            {t.notShown}
            <button type="button" className="rounded-sm text-dp-accent-ink underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70" onClick={() => setOpen((v) => !v)}>
              {open ? t.hideSource : t.showSource}
            </button>
          </p>
        )}
        {broken && open && <Source text={text} />}
      </div>
    </OutputActionsProvider>
  );
}
