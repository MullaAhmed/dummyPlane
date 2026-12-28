import { createContext, useContext } from "react";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { Hint } from "@/shell/buttons";
import { LINK_CLASS, renderMarkdown, type MarkdownOptions } from "@/studio/markdown";
import { CopyButton } from "./CopyButton";
import { Diagram } from "./Diagram";
import { fileInCode, fileOfLink } from "./fileNames";
import { httpUrl, openLink } from "./actions";
import { openuiMessages } from "./messages";

/**
 * What text that is not OpenUI Lang is drawn with, and the raw source of a program that did not draw: `Markdown` and `Source`, on the
 * palette's tokens (`./GeneratedText.tsx`). A program of OpenUI Lang is the kit's (`./kit/`), drawn with its own parts. No raw HTML
 * anywhere: every string is a text node.
 */

/** The house focus ring, on every control generated output draws. */
export const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70";

/** A block of code, with what copies it: in sight under the pointer and on the keyboard, out of the way of its first line's end. */
function CodeBlock({ code, language }: { code: string; language: string }) {
  const t = useMessages(openuiMessages);
  return (
    <div className="group/code relative min-w-0">
      <pre className="overflow-x-auto rounded-md border border-dp-line bg-dp-field p-2">
        <code className="font-mono text-xs" data-lang={language || undefined}>
          {code}
        </code>
      </pre>
      <CopyButton text={code} label={t.copyCode} className="absolute top-1 right-1 opacity-0 group-hover/code:opacity-100 focus-visible:opacity-100" />
    </div>
  );
}

/** Markdown's links, through the opener, http(s) only; any other link reads as its label. */
const WEB: MarkdownOptions = {
  fence: (code, language, closed, key) => (closed && language.toLowerCase() === "mermaid" ? <Diagram key={key} source={code} /> : <CodeBlock key={key} code={code} language={language} />),
  link: (href, label, key) =>
    httpUrl(href) ? (
      <Hint key={key} label={<span className="break-all">{href}</span>}>
        <button type="button" className={LINK_CLASS} onClick={() => openLink(href)}>
          {label}
        </button>
      </Hint>
    ) : null,
};

/** The files a text around may name: those of `folder` alone, and what opens one (a chat's, beside its conversation). */
export interface FilesOfText {
  folder: string;
  open: (path: string, line?: number) => void;
}
export const TextFiles = createContext<FilesOfText | null>(null);

const withFiles = ({ folder, open }: FilesOfText): MarkdownOptions => ({
  ...WEB,
  file: (name, label, key, inCode) => {
    const file = inCode ? fileInCode(name, folder) : fileOfLink(name, folder);
    return file ? (
      <Hint key={key} label={<span className="break-all">{file.line === undefined ? file.path : `${file.path}:${file.line}`}</span>}>
        <button type="button" data-file-link="" className={cn(LINK_CLASS, "text-left break-all")} onClick={() => open(file.path, file.line)}>
          {label}
        </button>
      </Hint>
    ) : null;
  },
});

/** The raw text, as written: what the user can always get back to. */
export function Source({ text }: { text: string }) {
  return <pre className="max-h-96 overflow-auto rounded-md border border-dp-line bg-dp-surface p-2 font-mono text-xs whitespace-pre-wrap break-words text-dp-text select-text">{text}</pre>;
}

/** A panel's small print: the edit panel's last report, a subagent's answer. */
export const COMPACT = "gap-1.5 text-xs";

/** A panel's reading sentence: a question put to the person, a plan's summary. The UI step (13 px), where the small print is 12 (audit 3 F-34). */
export const COMPACT_READING = "gap-1.5 text-(length:--text-ui)";

export function Markdown(props: { text: unknown; className?: string; compact?: boolean; reading?: boolean }) {
  const files = useContext(TextFiles);
  const options = files ? withFiles(files) : WEB;
  return (
    <div className={cn("min-w-0 break-words", props.className)}>
      {renderMarkdown(String(props.text ?? ""), props.reading ? { ...options, className: COMPACT_READING } : props.compact ? { ...options, className: COMPACT } : options)}
    </div>
  );
}
