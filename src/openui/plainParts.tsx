import { cn } from "@/lib/utils";
import { Hint } from "@/shell/buttons";
import { LINK_CLASS, renderMarkdown, type MarkdownOptions } from "@/studio/markdown";
import { Diagram } from "./Diagram";
import { httpUrl, openLink } from "./actions";

/**
 * What text that is not OpenUI Lang is drawn with, and the raw source of a program that did not draw: `Markdown` and `Source`, on the
 * palette's tokens (`./GeneratedText.tsx`). A program of OpenUI Lang is the kit's (`./kit/`), drawn with its own parts. No raw HTML
 * anywhere: every string is a text node.
 */

/** The house focus ring, on every control generated output draws. */
export const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70";

/** Markdown's links, through the opener, http(s) only; any other link reads as its label. */
const MARKDOWN: MarkdownOptions = {
  fence: (code, language, closed, key) => (closed && language.toLowerCase() === "mermaid" ? <Diagram key={key} source={code} /> : undefined),
  link: (href, label, key) =>
    httpUrl(href) ? (
      <Hint key={key} label={<span className="break-all">{href}</span>}>
        <button type="button" className={LINK_CLASS} onClick={() => openLink(href)}>
          {label}
        </button>
      </Hint>
    ) : null,
};

/** The raw text, as written: what the user can always get back to. */
export function Source({ text }: { text: string }) {
  return <pre className="max-h-96 overflow-auto rounded-md border border-dp-line bg-dp-surface p-2 font-mono text-xs whitespace-pre-wrap break-words text-dp-text select-text">{text}</pre>;
}

/** A panel's small print: the edit panel's last report, a subagent's answer. */
export const COMPACT = "gap-1.5 text-xs";

/** A panel's reading sentence: a question put to the person, a plan's summary. The UI step (13 px), where the small print is 12 (audit 3 F-34). */
export const COMPACT_READING = "gap-1.5 text-(length:--text-ui)";

export function Markdown(props: { text: unknown; className?: string; compact?: boolean; reading?: boolean }) {
  return (
    <div className={cn("min-w-0 break-words", props.className)}>
      {renderMarkdown(String(props.text ?? ""), props.reading ? { ...MARKDOWN, className: COMPACT_READING } : props.compact ? { ...MARKDOWN, className: COMPACT } : MARKDOWN)}
    </div>
  );
}
