import type { MouseEvent, ReactNode } from "react";
import { Square, SquareCheck } from "lucide-react";
import { openUrl } from "@/host";
import { routeThreadLink } from "@/links/route";
import { messages } from "@/i18n";
import { cn } from "@/lib/utils";
import { studioMessages } from "./messages";

/** The file's extension, lower case, without the dot; "" when it has none. */
export function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** The extensions read as Markdown: rendered in the code workspace and on a file node, offered by the ＋ menu's Markdown. */
export const MARKDOWN_EXTENSIONS = ["md", "markdown", "mdx"];

export const isMarkdown = (path: string) => MARKDOWN_EXTENSIONS.includes(extensionOf(path));

/**
 * Small, safe Markdown renderer producing React elements.
 * Never uses innerHTML: raw HTML in the source is shown as literal text.
 */

// The language, then whatever else the info string says (`title="a.json"`, `{1,3}`): never a backtick, or it is inline code.
const FENCE = /^\s*```\s*([\w+#.-]*)[^`]*$/;
// A closing sequence of hashes counts after a space only: `# C#` is a heading named "C#".
const HEADING = /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const HR = /^\s*([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s*>\s?(.*)$/;
/** A list's item: how far in it stands, its mark, the gap after it, its words. */
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(\S.*)$/;
/** An item that is a task: done or not. */
const TASK = /^\[([ xX])\]\s+(?=\S)/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
/** What stands inside a line, the first that fits at each place: a mark behind a backslash is that mark, and nothing else. */
const INLINE = new RegExp(
  [
    /\\(?<escaped>[!-/:-@[-`{-~])/,
    /``(?<code2>(?:[^`]|`(?!`))+)``/,
    /`(?<code>[^`]+)`/,
    /<(?<auto>https?:\/\/[^\s<>]+)>/,
    // An address on its own: what closes the sentence or the bracket around it is not of it.
    /(?<![\w/@.])(?<url>https?:\/\/(?:\([^\s()<>"`]*\)|[^\s()<>"`\]])*(?:\([^\s()<>"`]*\)|[^\s()<>"`\].,;:!?'*_~]))/,
    // An address may hold brackets of its own, and be followed by a title.
    /!\[(?<image>[^\]]*)\]\((?:[^()\s]|\([^()\s]*\))*(?:\s+"[^"\n]*")?\)/,
    /\[(?<label>[^\]]+)\]\((?<href>(?:[^()\s]|\([^()\s]*\))*)(?:\s+"[^"\n]*")?\)/,
    /\*\*\*(?<both>[^*\s](?:.*?[^*\s])?)\*\*\*/,
    /\*\*(?<bold>.+?)\*\*/,
    /(?<!\w)__(?<bold2>.+?)__(?!\w)/,
    /\*(?<em>[^*\s][^*]*?)\*/,
    /\b_(?<em2>[^_\s][^_]*?)_\b/,
    /~~(?<struck>[^~\s](?:[^~]*[^~\s])?)~~/,
    /(?<br>\n)/,
  ]
    .map((one) => one.source)
    .join("|"),
  "g",
);

/** A link in running text: the accent's ink, underlined, with the shared focus ring. */
export const LINK_CLASS =
  "rounded-sm text-dp-accent-ink underline underline-offset-2 transition-colors duration-(--dp-dur-fast) ease-(--dp-ease-out) hover:bg-dp-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70";

/** Hierarchy from size, then from ink, at one weight. */
const HEADING_CLASSES = [
  "text-lg font-medium",
  "text-base font-medium",
  "text-sm font-medium",
  "text-sm font-medium",
  "text-sm font-medium text-dp-text-2",
  "text-sm font-medium text-dp-text-2",
];

/** Returns the href if it is http(s), mailto or relative; otherwise null. */
export function safeHref(raw: string): string | null {
  const href = raw.trim();
  // Strip whitespace and control chars so "java\tscript:" cannot sneak through.
  const compact = href.replace(/[\u0000- ]/g, "").toLowerCase();
  const scheme = /^([a-z][a-z0-9+.-]*):/.exec(compact);
  if (!scheme) return href;
  return ["http", "https", "mailto"].includes(scheme[1]) ? href : null;
}

/**
 * Where the preview's relative links go: `from` is the file the Markdown is read from, and
 * `openFile` opens a project path in the studio. Without it, relative links stay text.
 */
export interface MarkdownLinks {
  from: string;
  openFile: (path: string) => void;
}

/**
 * A relative link of `from` as a project path: resolved against its folder (a leading `/` is the
 * project's root), without its `#fragment` or `?query`. null for a bare anchor, or a path that
 * climbs out of the project.
 */
export function resolveLink(from: string, href: string): string | null {
  const path = href.replace(/\\/g, "/").split(/[?#]/)[0];
  if (!path) return null;
  let decoded = path;
  try {
    decoded = decodeURI(path);
  } catch {
    // A stray % stays as it is.
  }
  const parts = decoded.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const part of decoded.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.pop() === undefined) return null;
  }
  return parts.length > 0 ? parts.join("/") : null;
}

/**
 * A click that opens the link itself: the webview never navigates or opens a window of its own.
 * The middle button too (auxclick), which would otherwise open a bare popup webview.
 */
function opener(open: () => void) {
  const go = (event: MouseEvent) => {
    event.preventDefault();
    open();
  };
  return { onClick: go, onAuxClick: (event: MouseEvent) => event.button === 1 && go(event) };
}

/** What a link does: the web and mail through the system's opener, a relative path in the studio; null when it goes nowhere. */
function linkAction(href: string, links: MarkdownLinks | undefined): (() => void) | null {
  if (/^(https?|mailto):/i.test(href)) return () => void (routeThreadLink(href) || openUrl(href));
  const path = links ? resolveLink(links.from, href) : null;
  return path === null || !links ? null : () => links.openFile(path);
}

/**
 * How a caller draws a link instead of the plain one: generated text opens its
 * links through the opener, http(s) only (`@/openui/plainParts`). Null draws the
 * label as plain text.
 */
export type LinkRenderer = (href: string, label: ReactNode[], key: number) => ReactNode | null;

/**
 * How Markdown is drawn: the studio preview's relative links (`from`,
 * `openFile`: `MarkdownLinks`), generated text's own links (`link`) and code (`fence`), and
 * classes merged over the block's own (`className`, a smaller size).
 */
export interface MarkdownOptions extends Partial<MarkdownLinks> {
  link?: LinkRenderer;
  /**
   * Draws a file the text names, as a link's target or in code (`inCode`): a name can also be a word, or an address. Null
   * for one that names none it can open.
   */
  file?: (name: string, label: ReactNode[], key: number, inCode: boolean) => ReactNode | null;
  /** Draws a fenced block, whole (`closed`) or still being written; undefined leaves it plain. */
  fence?: (code: string, language: string, closed: boolean, key: number) => ReactNode | undefined;
  className?: string;
}

const linksOf = (options: MarkdownOptions): MarkdownLinks | undefined =>
  options.from !== undefined && options.openFile ? { from: options.from, openFile: options.openFile } : undefined;

/** The options for a link's own words: a link in a link would open something else than it says. */
const inLink = (options: MarkdownOptions): MarkdownOptions => ({ ...options, link: () => null, file: undefined, from: undefined, openFile: undefined });

/** Renders inline formatting: code, bold, italic, links, images (as text). */
export function renderInline(text: string, options: MarkdownOptions = {}): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const m of text.matchAll(INLINE)) {
    const start = m.index ?? 0;
    const is = m.groups!;
    if (start > last) out.push(text.slice(last, start));
    last = start + m[0].length;
    const k = key++;
    const code = is.code ?? is.code2;
    const bold = is.bold ?? is.bold2;
    if (is.escaped !== undefined) {
      out.push(is.escaped);
    } else if (code !== undefined) {
      const words = is.code2 === undefined ? code : code.trim();
      const drawn = (
        <code key={k} className="rounded-sm bg-dp-field px-1 font-mono text-xs">
          {words}
        </code>
      );
      out.push(options.file?.(words, [drawn], k, true) ?? drawn);
    } else if (is.image !== undefined) {
      out.push(<span key={k} className="text-dp-text-3">[{is.image || messages(studioMessages).markdownImage}]</span>);
    } else if (is.label !== undefined || is.auto !== undefined || is.url !== undefined) {
      const target = is.href ?? is.auto ?? is.url;
      const href = safeHref(target);
      const label = is.label === undefined ? [target] : renderInline(is.label, inLink(options));
      const custom = href !== null && options.link ? options.link(href, label, k) : undefined;
      const file = is.label === undefined ? null : options.file?.(target, label, k, false);
      const action = href === null ? null : linkAction(href, linksOf(options));
      if (custom) out.push(custom);
      else if (file) out.push(file);
      else if (custom === null || href === null || action === null) out.push(<span key={k}>{label}</span>);
      else
        out.push(
          <a key={k} href={href} target="_blank" rel="noreferrer noopener" {...opener(action)} className={LINK_CLASS}>
            {label}
          </a>,
        );
    } else if (is.both !== undefined) {
      out.push(<strong key={k} className="font-semibold"><em>{renderInline(is.both, options)}</em></strong>);
    } else if (bold !== undefined) {
      out.push(<strong key={k} className="font-semibold">{renderInline(bold, options)}</strong>);
    } else if (is.struck !== undefined) {
      out.push(<del key={k}>{renderInline(is.struck, options)}</del>);
    } else if (is.br !== undefined) {
      out.push(<br key={k} />);
    } else {
      out.push(<em key={k}>{renderInline(is.em ?? is.em2, options)}</em>);
    }
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Splits a table row into trimmed cells, ignoring outer pipes. */
function splitRow(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
}

/** True when a line starts a non-paragraph block. */
function startsBlock(line: string, next: string | undefined): boolean {
  return (
    FENCE.test(line) || HEADING.test(line) || HR.test(line) || QUOTE.test(line) ||
    ITEM.test(line) || (line.includes("|") && next !== undefined && TABLE_SEP.test(next))
  );
}

/** Lists and quotes in one another stop being read at this depth: the rest is words. No text asks for more by accident. */
const MAX_DEPTH = 12;

/** One block of a text. `words`: it is a paragraph, and these are its words alone, for an item that is only that. */
interface Drawn {
  node: ReactNode;
  words?: ReactNode[];
}

const indentOf = (line: string) => line.length - line.trimStart().length;
const isOrdered = (mark: string) => mark.length > 1;

interface List {
  ordered: boolean;
  /** The number its first item has: a list cut in two by a paragraph or by code goes on where it was. */
  start: number;
  items: string[][];
  /** The line after it. */
  end: number;
}

/**
 * The list that begins at line `from`, each item with the lines that are its own, moved back to its margin: what stands
 * under its words (another list, code, a second paragraph), blank lines between them included.
 */
function readList(lines: readonly string[], from: number): List {
  const [, lead, mark] = ITEM.exec(lines[from])!;
  const margin = lead.length;
  const list: List = { ordered: isOrdered(mark), start: Number.parseInt(mark, 10) || 0, items: [], end: from };
  let item: string[] = [];
  /** Where the words of the item under way begin. */
  let inner = 0;
  let fenced = false;
  let blanks = 0;
  let i = from;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) {
      blanks++;
      continue;
    }
    const indent = indentOf(line);
    const next = ITEM.exec(line);
    // An item's code may hold anything, at any margin: it ends at its closing fence alone.
    const own = item.length > 0 && (fenced || indent >= Math.min(inner, margin + 2));
    if (!own) {
      if (next && isOrdered(next[2]) === list.ordered && !HR.test(line)) {
        item = [next[4]];
        list.items.push(item);
        // Words set far from their mark are code in it, not a margin of their own.
        inner = indent + next[2].length + (next[3].length > 4 ? 1 : next[3].length);
        fenced = FENCE.test(next[4]);
        blanks = 0;
        list.end = i + 1;
        continue;
      }
      // A line under an item's words, at the list's own margin, goes on with them; after a blank line, or as a block, it is no part of the list.
      if (blanks > 0 || startsBlock(line, lines[i + 1])) break;
    }
    for (; blanks > 0; blanks--) item.push("");
    item.push(line.slice(Math.min(indent, inner)));
    if (fenced ? /^\s*```\s*$/.test(line) : FENCE.test(line)) fenced = !fenced;
    list.end = i + 1;
  }
  return list;
}

/** One item: its words on its mark's line, then what else it holds. */
function drawItem(lines: readonly string[], key: number, options: MarkdownOptions, depth: number): ReactNode {
  const task = TASK.exec(lines[0]);
  const [first, ...more] = drawBlocks(task ? [lines[0].slice(task[0].length), ...lines.slice(1)] : lines, options, depth);
  const rest = first?.words ? more : first ? [first, ...more] : [];
  const under = rest.length > 0 && <div className="mt-1 flex flex-col gap-2">{rest.map(({ node }) => node)}</div>;
  if (!task) return <li key={key}>{first?.words}{under}</li>;
  const done = task[1] !== " ";
  const t = messages(studioMessages);
  const Box = done ? SquareCheck : Square;
  return (
    <li key={key} className="relative list-none">
      <Box role="img" aria-label={done ? t.taskDone : t.taskOpen} className="absolute top-[0.2em] -left-5 size-3.5 text-dp-text-2" />
      {first?.words}
      {under}
    </li>
  );
}

function drawList({ ordered, start, items }: List, key: number, options: MarkdownOptions, depth: number): ReactNode {
  const children = items.map((item, n) => drawItem(item, n, options, depth + 1));
  return ordered ? (
    <ol key={key} start={start === 1 ? undefined : start} className="list-decimal pl-5">{children}</ol>
  ) : (
    <ul key={key} className="list-disc pl-5">{children}</ul>
  );
}

/** A paragraph's lines in one, a break kept where the text asks for it: two spaces or a backslash at a line's end. */
const joined = (lines: readonly string[]) => lines.map((line, i) => (i === lines.length - 1 ? line : /(?: {2}|\\)$/.test(line) ? `${line.replace(/(?: +|\\)$/, "")}\n` : `${line} `)).join("");

function drawBlocks(lines: readonly string[], options: MarkdownOptions, depth: number): Drawn[] {
  const blocks: Drawn[] = [];
  const add = (node: ReactNode) => blocks.push({ node });
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const key = blocks.length;
    let m: RegExpExecArray | null;
    if (!line.trim()) {
      i++;
    } else if ((m = FENCE.exec(line))) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) code.push(lines[i++]);
      const closed = i < lines.length;
      i++;
      add(
        options.fence?.(code.join("\n"), m[1], closed, key) ?? <pre key={key} className="overflow-x-auto rounded-md border border-dp-line bg-dp-field p-2">
          <code className="font-mono text-xs" data-lang={m[1] || undefined}>
            {code.join("\n")}
          </code>
        </pre>,
      );
    } else if ((m = HEADING.exec(line))) {
      const level = m[1].length;
      const Tag = `h${level}` as "h1";
      add(<Tag key={key} className={`text-dp-text ${HEADING_CLASSES[level - 1]}`}>{renderInline(m[2], options)}</Tag>);
      i++;
    } else if (HR.test(line)) {
      add(<hr key={key} className="border-dp-line" />);
      i++;
    } else if (depth < MAX_DEPTH && QUOTE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && (m = QUOTE.exec(lines[i]))) {
        inner.push(m[1]);
        i++;
      }
      add(
        <blockquote key={key} className="border-l-2 border-dp-line pl-3 text-dp-text-2">
          <div className={cn("flex flex-col gap-2 text-sm text-dp-text", options.className)}>{drawBlocks(inner, options, depth + 1).map(({ node }) => node)}</div>
        </blockquote>,
      );
    } else if (depth < MAX_DEPTH && ITEM.test(line)) {
      const list = readList(lines, i);
      i = list.end;
      add(drawList(list, key, options, depth));
    } else if (line.includes("|") && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1])) {
      const head = splitRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(splitRow(lines[i++]));
      add(
        <div key={key} className="overflow-x-auto">
          {/* Its text is the size of the words around it, whatever that is; wider than its place, it scrolls. */}
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-dp-line">{head.map((c, n) => <th key={n} className="px-2 py-1.5 text-left align-bottom text-xs font-medium text-dp-text-2 first:pl-0 last:pr-0">{renderInline(c, options)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r} className="border-b border-dp-line last:border-b-0">{row.map((c, n) => <td key={n} className="px-2 py-2 align-top first:pl-0 last:pr-0">{renderInline(c, options)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    } else {
      const para: string[] = [line];
      i++;
      while (i < lines.length && lines[i].trim() && !startsBlock(lines[i], lines[i + 1])) para.push(lines[i++]);
      const words = renderInline(joined(para), options);
      blocks.push({ node: <p key={key}>{words}</p>, words });
    }
  }
  return blocks;
}

/**
 * Renders a Markdown string as React nodes; `options.from` and `openFile` make its
 * relative links open in the studio, `options.link` draws its links, `className` sizes it.
 */
export function renderMarkdown(source: string, options: MarkdownOptions = {}): ReactNode {
  // A byte order mark comes in front of the first line of a file saved by Notepad or PowerShell.
  const lines = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  return <div className={cn("flex flex-col gap-2 text-sm text-dp-text", options.className)}>{drawBlocks(lines, options, 0).map(({ node }) => node)}</div>;
}
