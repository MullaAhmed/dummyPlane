import { createParser } from "@openuidev/react-lang";
import { httpUrl } from "../actions";
import { kitLibrary } from "../kit/library";
import { call, print, toAction, type Call, type Value } from "./printer";
import { legacyLibrary } from "./library";

/**
 * An old ("v1") program written for the kit (card C1 of the output-nodes plan,
 * §2.3): the same words, in the kit's components, so one renderer and one look
 * serve what was stored before the kit and what is written now. It is text to
 * text: the old program is read with the old library, its tree is mapped to
 * calls of the kit, and the printer writes them (`./printer.ts`). Stored
 * outputs are never rewritten: this runs when an output is drawn, copied or
 * read by an agent.
 *
 * What is dropped, on purpose: a Stat's tone (the kit's figure colours only its
 * trend), a first Heading that says the output's title (its header says it).
 * What is kept: every word, and a Breakdown's tones (its parts are states).
 */

export interface ToKitOptions {
  /** The output's title: a first Heading that says the same is dropped. */
  title?: string;
}

/** The kit's gap names for the old three. */
const GAP = { sm: "s", md: "m", lg: "l" } as const;
const plain = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

interface Element {
  type: "element";
  typeName: string;
  props: Record<string, unknown>;
}
const isElement = (value: unknown): value is Element => typeof value === "object" && value !== null && (value as { type?: unknown }).type === "element";
const text = (value: unknown): string => (typeof value === "string" ? value : typeof value === "number" ? String(value) : "");
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
/** A number the parser read, or 0 for one it cannot write (1e999 reads as Infinity: a bar with no share, as it always drew). */
const finite = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const optionalString = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined);

/** Which components a slot of a kit component takes, by its schema; "any" for a slot that takes everything. */
const slots = new Map<string, Set<string> | "any">();
function accepts(parent: string, prop: string, child: string): boolean {
  const key = `${parent}.${prop}`;
  if (!slots.has(key)) {
    const defs = (kitLibrary.toJSONSchema() as { $defs?: Record<string, { properties?: Record<string, unknown> }> }).$defs ?? {};
    const refs = new Set<string>();
    const walk = (node: unknown): void => {
      if (typeof node !== "object" || node === null) return;
      const record = node as Record<string, unknown>;
      if (typeof record.$ref === "string") refs.add(record.$ref.split("/").pop()!);
      for (const value of Object.values(record)) walk(value);
    };
    walk(defs[parent]?.properties?.[prop]);
    slots.set(key, refs.size === 0 ? "any" : refs);
  }
  const allowed = slots.get(key)!;
  return allowed === "any" || allowed.has(child);
}

interface Context {
  title: string;
  headings: number;
  ids: number;
}

/** The nodes of `children` for the slot `parent.prop`: what the slot refuses goes in a Stack. */
function within(parent: string, prop: string, nodes: Value[]): Value[] {
  return nodes.map((node) => (typeof node === "object" && node !== null && !Array.isArray(node) && "name" in node && !accepts(parent, prop, (node as Call).name) ? call("Stack", { children: [node] }) : node));
}

function children(items: unknown, context: Context, parent: string, prop = "children"): Value[] {
  return within(
    parent,
    prop,
    list(items).flatMap((item): Value[] => (isElement(item) ? convert(item, context) : item === null || item === undefined || item === "" ? [] : [call("TextContent", { text: text(item) })])),
  );
}

/** One node for a place that holds one (a table cell): several become a Stack. */
function single(nodes: Value[]): Value {
  return nodes.length === 1 ? nodes[0] : call("Stack", { children: nodes });
}

function convert(element: Element, context: Context): Value[] {
  const p = element.props;
  switch (element.typeName) {
    case "Stack": {
      const gap = typeof p.gap === "string" && p.gap in GAP ? GAP[p.gap as keyof typeof GAP] : undefined;
      return [call("Stack", { children: children(p.children, context, "Stack"), direction: gap ? "column" : undefined, gap })];
    }
    case "Row":
      return [call("Stack", { children: children(p.children, context, "Stack"), direction: "row", gap: typeof p.gap === "string" && p.gap in GAP ? GAP[p.gap as keyof typeof GAP] : undefined, align: undefined, justify: undefined, wrap: true })];
    case "Card": {
      const title = text(p.title);
      if (p.collapsed === true) return [call("Accordion", { items: [call("AccordionItem", { value: `c${++context.ids}`, trigger: title || "Details", content: children(p.children, context, "AccordionItem", "content") })] })];
      return [call("Card", { children: [...(title ? [call("CardHeader", { title })] : []), ...children(p.children, context, "Card")] })];
    }
    case "Tabs":
      return [
        call("Tabs", {
          items: list(p.tabs)
            .filter(isElement)
            .map((tab) => call("TabItem", { value: `t${++context.ids}`, trigger: tab.props.count !== undefined && tab.props.count !== null && tab.props.count !== "" ? `${text(tab.props.label)} · ${text(tab.props.count)}` : text(tab.props.label), content: children(tab.props.children, context, "TabItem", "content") })),
        }),
      ];
    case "Tab": {
      // A Tab outside Tabs was a titled group, its count beside the title: a Card.
      const count = p.count === undefined || p.count === null || p.count === "" ? "" : ` · ${text(p.count)}`;
      return [call("Card", { children: [call("CardHeader", { title: `${text(p.label)}${count}` }), ...children(p.children, context, "Card")] })];
    }
    case "Heading": {
      const words = text(p.text);
      if (context.headings++ === 0 && context.title && plain(words) === context.title) return [];
      const level = typeof p.level === "number" ? p.level : 1;
      return [call("TextContent", { text: words, size: level <= 1 ? "large-heavy" : level === 2 ? "large" : "small-heavy" })];
    }
    case "Text":
      return [call("TextContent", { text: text(p.text), size: p.tone === "muted" ? "small" : undefined })];
    case "Markdown":
      return [call("MarkDownRenderer", { textMarkdown: text(p.text) })];
    case "List":
      return [call("MarkDownRenderer", { textMarkdown: list(p.items).map((item, i) => `${p.ordered === true ? `${i + 1}.` : "-"} ${text(item)}`).join("\n") })];
    case "Table": {
      const columns = list(p.columns).map(text);
      const rows = list(p.rows).map((row) => (Array.isArray(row) ? row : [row]));
      const width = Math.max(columns.length, ...rows.map((row) => row.length), 0);
      const cols = Array.from({ length: width }, (_, i) => {
        const cells = rows.map((row) => row[i]);
        const filled = cells.filter((cell) => cell !== null && cell !== undefined && cell !== "");
        const data = cells.map((cell): Value => (isElement(cell) ? single(convert(cell, context)) : typeof cell === "string" || typeof cell === "number" ? cell : null));
        return call("Col", { label: columns[i] ?? "", data, type: filled.length > 0 && filled.every((cell) => typeof cell === "number") ? "number" : undefined });
      });
      return [call("Table", { columns: cols })];
    }
    case "KeyValue":
      return [
        call("EntityList", {
          rows: list(p.items)
            .filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
            .map((item) => ({ left: text(item.label), right: text(item.value), rightVariant: typeof item.value === "number" ? "number" : "text" })),
          size: "default",
        }),
      ];
    case "Stat":
      // One figure, as it is written now: a stat tile whose note is the label, then the delta. (It was a label over a figure in a Stack of
      // their own, which a row of figures could not lay out as a strip.)
      return [call("MetricIndicatorInline", { value: typeof p.value === "number" ? finite(p.value) : text(p.value), subtext: [text(p.label), optionalString(p.delta)].filter(Boolean).join(" · ") || undefined })];
    case "Breakdown": {
      const items = list(p.items).filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null);
      const title = optionalString(p.title);
      // The parts are states when they carry tones: the tones stay, so a Failed part is danger (a bar of untoned parts takes the categorical palette).
      const tones = items.some((item) => optionalString(item.tone)) ? items.map((item) => optionalString(item.tone) ?? null) : undefined;
      return [...(title ? [call("InlineHeader", { heading: title })] : []), call("SingleStackedBarChart", { labels: items.map((item) => text(item.label)), values: items.map((item) => finite(item.value)), tones })];
    }
    case "Badge":
      return [call("Tag", { text: text(p.text), variant: optionalString(p.tone) })];
    case "Callout": {
      const tone = text(p.tone);
      const title = optionalString(p.title);
      return title ? [call("Callout", { variant: tone === "danger" ? "error" : tone, title, description: text(p.text) })] : [call("TextCallout", { variant: tone, title: undefined, description: text(p.text) })];
    }
    case "Code":
      return [call("CodeBlock", { language: optionalString(p.language) ?? "text", codeString: text(p.code) })];
    case "Progress":
      return [call("Progress", { value: finite(p.value), max: typeof p.max === "number" && Number.isFinite(p.max) ? p.max : undefined, label: optionalString(p.label), variant: optionalString(p.tone) })];
    case "Link": {
      // As it always read: an address that is not http(s) is its label, no link.
      const url = httpUrl(p.url);
      return url ? [call("Button", { label: text(p.label), action: toAction("OpenUrl", url), variant: "tertiary" })] : [call("TextContent", { text: text(p.label) || text(p.url) })];
    }
    case "Image":
      return [call("Image", { alt: text(p.alt), src: text(p.path), caption: optionalString(p.caption), width: typeof p.width === "number" && Number.isFinite(p.width) ? p.width : undefined })];
    case "Divider":
      return [call("Separator", {})];
    case "BarChart": {
      const title = optionalString(p.title);
      return [...(title ? [call("InlineHeader", { heading: title })] : []), call("BarChart", { labels: list(p.labels).map(text), series: [call("Series", { category: title ?? "Value", values: list(p.values).map(finite) })] })];
    }
    case "LineChart": {
      const title = optionalString(p.title);
      const series = list(p.series).filter((s): s is Record<string, unknown> => typeof s === "object" && s !== null);
      return [...(title ? [call("InlineHeader", { heading: title })] : []), call("LineChart", { labels: list(p.labels).map(text), series: series.map((s) => call("Series", { category: text(s.name), values: list(s.values).map(finite) })) })];
    }
    case "Button": {
      // With no message the old button was greyed: the kit's, with no action, is.
      const message = text(p.message).trim();
      return [call("Button", { label: text(p.label), action: message ? toAction("ToAssistant", message) : undefined, variant: "secondary" })];
    }
    default:
      return [];
  }
}

let parser: ReturnType<typeof createParser> | null = null;

/** The kit calls an old program stands for, or null when it is not a program of the old library (no root). */
export function toKitTree(source: string, options: ToKitOptions = {}): Value | null {
  parser ??= createParser(legacyLibrary.toJSONSchema(), legacyLibrary.root);
  let root: unknown;
  try {
    root = parser.parse(source).root;
  } catch {
    return null;
  }
  if (!isElement(root)) return null;
  const nodes = convert(root, { title: plain(options.title ?? ""), headings: 0, ids: 0 });
  return nodes.length === 1 ? nodes[0] : call("Stack", { children: nodes });
}

/** An old program as a program of the kit, in text. A text that is no old program comes back as it is. */
export function toKit(source: string, options: ToKitOptions = {}): string {
  const tree = toKitTree(source, options);
  return tree === null ? source : `root = ${print(tree)}`;
}
