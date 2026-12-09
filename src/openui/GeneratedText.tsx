import { lazy, Suspense } from "react";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import type { ParseResult } from "@openuidev/react-lang";
import type { OutputActions } from "./actions";
import { looksLikeOpenUI } from "./detect";
import { Markdown, Source } from "./plainParts";

/**
 * OpenUI's parser and renderer (the kit's), loaded the first time some text is OpenUI Lang: a chunk of its own.
 */
const OpenUIView = lazy(() => import("./kit/KitOutputView"));

export interface GeneratedTextProps {
  text: string;
  /** The text is still arriving: a name used before it is defined is not an error yet. */
  isStreaming?: boolean;
  /** What its Buttons do (send to an agent); without, they are disabled. */
  actions?: OutputActions;
  /** Show the raw text instead (the output node's "Show source"). */
  source?: boolean;
  /** Markdown at a panel's small print (12px) instead of 14px. */
  compact?: boolean;
  /** Markdown at a panel's reading step (13px), for what the person must read: a question put to them, a plan's summary. */
  reading?: boolean;
  /** The output's title, which its header shows: a first heading of an old program that says it again is left out. */
  title?: string;
  /** Called whenever an OpenUI program is read again, with what the kit parsed (the output node reads its verdict from it); never for Markdown. */
  onParseResult?: (result: ParseResult | null) => void;
  className?: string;
}

/**
 * Text an agent or a model wrote, shown in the app's own style: OpenUI Lang
 * (a program with a `root =` line) through the kit, anything
 * else as Markdown, so plain text and Markdown read as they always did.
 * OpenUI itself loads only when a text needs it (`./kit/KitOutputView.tsx`); until
 * it is there, or if it cannot load, the raw text shows: never a blank.
 */
export function GeneratedText(props: GeneratedTextProps) {
  const { text, source = false, compact = false, reading = false, className } = props;
  if (source) return <Source text={text} />;
  if (!looksLikeOpenUI(text)) return <Markdown text={text} compact={compact} reading={reading} className={className} />;
  return (
    <ErrorBoundary scope="generated text" fallback={() => <Source text={text} />}>
      <Suspense fallback={<Source text={text} />}>
        <OpenUIView {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}
