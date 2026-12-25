import type { MouseEvent, ReactNode } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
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
const UL = /^\s*[-*+]\s+(.*)$/;
const OL = /^\s*\d+[.)]\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const INLINE =
  /`([^`]+)`|!\[([^\]]*)\]\(([^)\s]*)\)|\[([^\]]+)\]\(([^)\s]*)\)|\*\*(.+?)\*\*|(?<!\w)__(.+?)__(?!\w)|\*([^*\s][^*]*?)\*|\b_([^_\s][^_]*?)_\b/g;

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
 * `openFile`: `MarkdownLinks`), generated text's own links (`link`), and
 * classes merged over the block's own (`className`, a smaller size).
 */
export interface MarkdownOptions extends Partial<MarkdownLinks> {
  link?: LinkRenderer;
  className?: string;
}

const linksOf = (options: MarkdownOptions): MarkdownLinks | undefined =>
  options.from !== undefined && options.openFile ? { from: options.from, openFile: options.openFile } : undefined;

/** Renders inline formatting: code, bold, italic, links, images (as text). */
export function renderInline(text: string, options: MarkdownOptions = {}): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const m of text.matchAll(INLINE)) {
    const start = m.index ?? 0;
    if (start > last) out.push(text.slice(last, start));
    last = start + m[0].length;
    const k = key++;
    if (m[1] !== undefined) {
      out.push(
        <code key={k} className="rounded-sm bg-dp-field px-1 font-mono text-xs">
          {m[1]}
        </code>,
      );
    } else if (m[2] !== undefined) {
      out.push(<span key={k} className="text-dp-text-3">[{m[2] || messages(studioMessages).markdownImage}]</span>);
    } else if (m[4] !== undefined) {
      const href = safeHref(m[5]);
      const label = renderInline(m[4], options);
      const custom = href !== null && options.link ? options.link(href, label, k) : undefined;
      const action = href === null ? null : linkAction(href, linksOf(options));
      if (custom !== undefined) out.push(custom ?? <span key={k}>{label}</span>);
      else if (href === null || action === null) out.push(<span key={k}>{label}</span>);
      else
        out.push(
          <a key={k} href={href} target="_blank" rel="noreferrer noopener" {...opener(action)} className={LINK_CLASS}>
            {label}
          </a>,
        );
    } else if (m[6] !== undefined || m[7] !== undefined) {
      out.push(<strong key={k} className="font-semibold">{renderInline(m[6] ?? m[7], options)}</strong>);
    } else {
      out.push(<em key={k}>{renderInline(m[8] ?? m[9], options)}</em>);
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
    UL.test(line) || OL.test(line) || (line.includes("|") && next !== undefined && TABLE_SEP.test(next))
  );
}

/**
 * Renders a Markdown string as React nodes; `options.from` and `openFile` make its
 * relative links open in the studio, `options.link` draws its links, `className` sizes it.
 */
export function renderMarkdown(source: string, options: MarkdownOptions = {}): ReactNode {
  // A byte order mark comes in front of the first line of a file saved by Notepad or PowerShell.
  const lines = source.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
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
      i++;
      blocks.push(
        <pre key={key} className="overflow-x-auto rounded-md border border-dp-line bg-dp-field p-2">
          <code className="font-mono text-xs" data-lang={m[1] || undefined}>
            {code.join("\n")}
          </code>
        </pre>,
      );
    } else if ((m = HEADING.exec(line))) {
      const level = m[1].length;
      const Tag = `h${level}` as "h1";
      blocks.push(<Tag key={key} className={`text-dp-text ${HEADING_CLASSES[level - 1]}`}>{renderInline(m[2], options)}</Tag>);
      i++;
    } else if (HR.test(line)) {
      blocks.push(<hr key={key} className="border-dp-line" />);
      i++;
    } else if (QUOTE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && (m = QUOTE.exec(lines[i]))) {
        inner.push(m[1]);
        i++;
      }
      blocks.push(
        <blockquote key={key} className="border-l-2 border-dp-line pl-3 text-dp-text-2">
          {renderMarkdown(inner.join("\n"), options)}
        </blockquote>,
      );
    } else if (UL.test(line) || OL.test(line)) {
      const ordered = OL.test(line);
      const re = ordered ? OL : UL;
      const items: string[] = [];
      while (i < lines.length && (m = re.exec(lines[i]))) {
        items.push(m[1]);
        i++;
      }
      const children = items.map((item, n) => <li key={n}>{renderInline(item, options)}</li>);
      blocks.push(
        ordered ? (
          <ol key={key} className="list-decimal pl-5">{children}</ol>
        ) : (
          <ul key={key} className="list-disc pl-5">{children}</ul>
        ),
      );
    } else if (line.includes("|") && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1])) {
      const head = splitRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(splitRow(lines[i++]));
      blocks.push(
        <div key={key} className="overflow-x-auto">
          {/* Its text is the size of the words around it, whatever that is; wider than its place, it scrolls. */}
          <table className="w-full border-collapse">
            <thead>
              <tr>{head.map((c, n) => <th key={n} className="border border-dp-line px-2 py-1 text-left">{renderInline(c, options)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r}>{row.map((c, n) => <td key={n} className="border border-dp-line px-2 py-1">{renderInline(c, options)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    } else {
      const para: string[] = [line];
      i++;
      while (i < lines.length && lines[i].trim() && !startsBlock(lines[i], lines[i + 1])) para.push(lines[i++]);
      blocks.push(<p key={key}>{renderInline(para.join(" "), options)}</p>);
    }
  }
  return <div className={cn("flex flex-col gap-2 text-sm text-dp-text", options.className)}>{blocks}</div>;
}
