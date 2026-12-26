import { lazy, Suspense, useState, type ComponentType } from "react";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import type { ParseResult } from "@openuidev/react-lang";
import type { OutputActions } from "./actions";
import { looksLikeOpenUI } from "./detect";
import { Markdown, Source } from "./plainParts";

/**
 * OpenUI's parser and renderer (the kit's), loaded the first time some text is OpenUI Lang: a chunk of its own. Once here it is
 * drawn as itself, with no `lazy`: that one waits on its first render even when its code is here, and React then holds what
 * stands in its place about 300 ms (`@/lib/lazyAhead.ts`, whose screens are fetched ahead; this one is not, for its weight).
 */
let kit: ComponentType<GeneratedTextProps> | undefined;
/** Awaited by a page made to show outputs (`@/outputPage/page.tsx`) before it draws: its first is then drawn at once. */
export const loadKit = () =>
  import("./kit/KitOutputView").then((module) => {
    kit = module.default;
    return module;
  });
const LateView = lazy(loadKit);

function OpenUIView(props: GeneratedTextProps) {
  // Chosen once: a kit that arrives while this one shows must not swap the component and lose what it holds (an open tab).
  const [View] = useState<ComponentType<GeneratedTextProps>>(() => kit ?? LateView);
  return <View {...props} />;
}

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
 * OpenUI itself loads only when a text needs it (`./kit/KitOutputView.tsx`). Until
 * it is there an empty block stands, never the program, which read as a fault; if it cannot load, the raw text shows.
 * An output's own box holds its height meanwhile (`@/nodes/output/fitHeight.ts` waits for something to be drawn);
 * a panel's small print keeps the room of a few lines.
 */
export function GeneratedText(props: GeneratedTextProps) {
  const { text, source = false, compact = false, reading = false, className } = props;
  if (source) return <Source text={text} />;
  if (!looksLikeOpenUI(text)) return <Markdown text={text} compact={compact} reading={reading} className={className} />;
  return (
    <ErrorBoundary scope="generated text" fallback={() => <Source text={text} />}>
      <Suspense fallback={<div aria-busy="true" data-output-loading="" className={compact ? "min-h-12" : undefined} />}>
        <OpenUIView {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}
