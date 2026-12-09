import { actionSteps, readKit } from "./kit/check";
import { toKit } from "./legacy/toKit";
import { programLibrary } from "./legacy/version";

/**
 * Programs of OpenUI's kit as Markdown (card C2 of the output-nodes plan):
 * what "Copy as text" puts on the clipboard and what read_node gives an agent,
 * for a program of the kit, and for an old one read in the kit's components
 * first. Apart from `./plainText.ts` (the old library's walker) so that
 * loading that one never loads the kit: card D1a wires this one in.
 */

type Element = { type: "element"; typeName: string; props: Record<string, unknown> };

const isElement = (value: unknown): value is Element => typeof value === "object" && value !== null && (value as { type?: unknown }).type === "element";
const str = (value: unknown) => (value == null ? "" : typeof value === "string" ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : "");
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** The words of a table cell, on one line: a component in it (a Tag) as its text. */
const kitCell = (value: unknown): string => (isElement(value) ? kitText(value) : str(value)).replace(/\|/g, "\\|").replace(/\n/g, " ");

/** A Markdown table of kit columns: the labels, then one row per entry of the longest column. */
function kitTable(headers: unknown[], columns: unknown[][]): string {
  const width = headers.length;
  if (width === 0) return "";
  const rows = Math.max(0, ...columns.map((column) => column.length));
  const line = (cells: unknown[]) => `| ${cells.map(kitCell).join(" | ")} |`;
  return [line(headers), `|${" --- |".repeat(width)}`, ...Array.from({ length: rows }, (_, r) => line(columns.map((column) => column[r])))].join("\n");
}

const kitBlocks = (values: unknown): string => list(values).map(kitText).filter(Boolean).join("\n\n");
const figure = str;

/** A chart as a table: the labels down, one column per series; empty when there is nothing to say. */
function chartText(labels: unknown, series: unknown): string {
  const named = list(series).filter(isElement);
  return kitTable(["", ...named.map((s) => str(s.props.category))], [list(labels), ...named.map((s) => list(s.props.values))]);
}

/** A kit component as Markdown: what "Copy as text" and read_node give for a program of the kit. */
function kitText(value: unknown): string {
  if (!isElement(value)) return str(value);
  const p = value.props;
  switch (value.typeName) {
    case "Stack":
    case "Card":
    case "Buttons":
      return value.typeName === "Buttons" ? kitBlocks(p.buttons) : kitBlocks(p.children);
    case "CardHeader":
      return [str(p.title) && `### ${str(p.title)}`, str(p.subtitle)].filter(Boolean).join("\n\n");
    case "InlineHeader":
      return [str(p.heading) && `**${str(p.heading)}**`, str(p.description)].filter(Boolean).join("\n\n");
    case "Tabs":
    case "Accordion":
      return kitBlocks(p.items);
    case "TabItem":
    case "AccordionItem":
      return [`### ${str(p.trigger)}`, kitBlocks(p.content)].join("\n\n");
    case "TextContent":
      return str(p.text);
    case "MarkDownRenderer":
      return str(p.textMarkdown);
    case "Callout":
      return `> ${str(p.title) ? `**${str(p.title)}**: ` : ""}${str(p.description)}`;
    case "TextCallout":
      return `> ${str(p.title) ? `**${str(p.title)}**: ` : ""}${str(p.description)}`;
    case "Table": {
      const cols = list(p.columns).filter(isElement);
      return kitTable(cols.map((col) => col.props.label), cols.map((col) => list(col.props.data)));
    }
    case "Tag":
      return str(p.text);
    case "TagBlock":
      return list(p.tags).map((tag) => `[${str(tag)}]`).join(" ");
    case "MetricIndicatorInline":
      return `${figure(p.value)}${str(p.subtext) ? ` (${str(p.subtext)})` : ""}`;
    case "MetricIndicatorWithStrikethrough":
      return `${figure(p.value)}${p.previousValue !== undefined ? ` (was ${figure(p.previousValue)})` : ""}${str(p.subtext) ? ` (${str(p.subtext)})` : ""}`;
    case "Steps":
      return list(p.items)
        .filter(isElement)
        .map((step, i) => `${i + 1}. ${str(step.props.title)}${str(step.props.status) ? ` (${str(step.props.status)})` : ""}${str(step.props.details) ? `: ${str(step.props.details)}` : ""}`)
        .join("\n");
    case "EntityList":
      return list(p.rows)
        .map((row) => (typeof row === "object" && row !== null ? (row as Record<string, unknown>) : {}))
        .map((row) => `- ${str(row.left)}: ${str(row.right)}`)
        .join("\n");
    case "CodeBlock": {
      // A fence longer than any run of backticks in the code, as CommonMark reads one: the code's own ``` never closes it.
      const code = str(p.codeString);
      const longest = Math.max(0, ...(code.match(/`+/g) ?? []).map((run) => run.length));
      const fence = "`".repeat(Math.max(3, longest + 1));
      const language = str(p.language) === "text" ? "" : str(p.language);
      return `${fence}${language}\n${code}\n${fence}`;
    }
    case "Progress": {
      const max = typeof p.max === "number" && p.max > 0 ? p.max : 100;
      // As the bar draws it: a value that is no finite number is 0%.
      const now = typeof p.value === "number" && Number.isFinite(p.value) ? Math.min(Math.max(p.value, 0), max) : 0;
      return `${str(p.label) || "Progress"}: ${Math.round((now / max) * 100)}%`;
    }
    case "Button": {
      // A link is its address; a button that types a message into a terminal has nothing to say in text.
      const url = actionSteps(p.action).find((step) => step.name === "OpenUrl")?.args?.[0];
      return url?.k === "Str" && typeof url.v === "string" ? `[${str(p.label) || url.v}](${url.v})` : "";
    }
    case "Image":
      // The picture is a file of this machine: an agent reading the text gets its path, to open it.
      return [`![${str(p.alt)}](<${str(p.src)}>)`, str(p.caption)].filter(Boolean).join("\n");
    case "Separator":
      return "---";
    case "BarChart":
    case "LineChart":
    case "AreaChart":
    case "HorizontalBarChart":
    case "RadarChart":
      return chartText(p.labels, p.series);
    case "SingleStackedBarChart":
    case "PieChart":
    case "RadialChart": {
      const labels = list(p.labels);
      const values = list(p.values);
      const total = values.reduce<number>((sum, v) => sum + (typeof v === "number" && v > 0 ? v : 0), 0);
      const share = (v: unknown) => (total > 0 && typeof v === "number" && v > 0 ? ` (${Math.round((v / total) * 100)}%)` : "");
      return labels.map((label, i) => `- ${str(label)}: ${str(values[i])}${share(values[i])}`).join("\n");
    }
    default:
      return kitBlocks(Object.values(p).filter((v) => Array.isArray(v)).flat());
  }
}

/** `text` as Markdown when it is a program of the kit: walked component by component; anything else as written. */
export function kitAsText(text: string): string {
  const parsed = readKit(text);
  return parsed?.root ? kitText(parsed.root) : text;
}

/**
 * `text` as Markdown, whichever library it is written in: a program of the
 * kit as it is, an old one read in the kit's components first
 * (`./legacy/toKit.ts`), anything else as written. What the old walker above
 * says of an old program, in the same words.
 */
export function programAsText(text: string): string {
  if (!/^\s*root\s*=/.test(text)) return text;
  return kitAsText(programLibrary(text) === "v1" ? toKit(text) : text);
}
