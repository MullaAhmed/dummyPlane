import { IMAGE_FILE, LOCAL_PATH } from "@/ipc/outputImage";

/**
 * What will read badly in an output of the kit that parses (card C3 of the
 * output-nodes plan): long prose, a status written as a word, the title said
 * twice, a column of open Cards, too many Callouts, a strip of too many
 * figures, a figure with a sentence for a note, a verdict whose title runs on,
 * a chart of one or two bars or of too many series or parts, a Table
 * wider than the output, a picture that will be refused or that says nothing
 * to a screen reader, a wall of pictures. `show_output` says so and shows it
 * anyway; at most five lines, the first five found. The words name the kit's
 * components, the ones an agent wrote.
 */

/** Past these, an output reads like the terminal it should beat. */
export const LONG_TEXT = 320;
export const MANY_CARDS = 3;
/** One verdict stands out; past two, none does. */
export const MANY_CALLOUTS = 2;
/** A strip of figures holds four across an output. */
export const MANY_FIGURES = 4;
/** Under a figure stands a label of one to three words: past this, the note is a sentence. */
export const LONG_NOTE = 32;
/** A verdict's title is a headline: past this it wraps, and reads as a paragraph. */
export const LONG_VERDICT = 64;
/** One or two bars are figures, not a chart. */
export const FEW_BARS = 3;
/** Past six parts, a split bar's slivers cannot be told apart. */
export const MANY_PARTS = 6;
/** Past four lines, a chart is a tangle. */
export const MANY_SERIES = 4;
/** Past five columns, a Table crowds the output and may scroll sideways. */
export const MANY_COLUMNS = 5;
/** Past a dozen thumbnails shown at once, an output is a wall of pictures. */
export const MANY_IMAGES = 12;
const MAX_WARNINGS = 5;

/** The words a status is written in, when it should be a Tag. */
const STATUS_WORDS = new Set(["pass", "passed", "ok", "done", "fail", "failed", "error", "blocked", "skipped", "waiting", "todo", "to do"]);

type Element = { type: "element"; typeName: string; props: Record<string, unknown> };
const isElement = (value: unknown): value is Element => typeof value === "object" && value !== null && (value as { type?: unknown }).type === "element";
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const count = (value: unknown) => list(value).length;
const plain = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();
const opening = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 40 ? `${line.slice(0, 40)}…` : line;
};
const isFigure = (el: unknown): boolean => isElement(el) && (el.typeName === "MetricIndicatorInline" || el.typeName === "MetricIndicatorWithStrikethrough" || (el.typeName === "Stack" && list(el.props.children).some(isFigure)));

/**
 * How many Images show at once: those in an Accordion are folded, and Tabs show
 * one Tab at a time (the most of its Tabs counts).
 */
function imagesShown(node: unknown): number {
  if (Array.isArray(node)) return node.reduce((sum: number, child) => sum + imagesShown(child), 0);
  if (!isElement(node)) return 0;
  if (node.typeName === "Image") return 1;
  if (node.typeName === "Accordion") return 0;
  const inside = (value: unknown) => (typeof value === "object" && value !== null ? imagesShown(value) : 0);
  if (node.typeName === "Tabs") return Math.max(0, ...list(node.props.items).map((item) => (isElement(item) ? inside(item.props.content) : 0)));
  return Object.values(node.props).reduce((sum: number, value) => sum + inside(value), 0);
}

const MARKDOWN_IMAGE = /!\[[^\]]*\]\(\s*<?https?:\/\//i;

export interface ReadabilityContext {
  /** The output's title, which its header shows. */
  title?: string;
}

/** The warnings for a program of the kit, from its parse tree's root. */
export function readabilityKit(root: unknown, context: ReadabilityContext = {}): string[] {
  const warnings: string[] = [];
  const title = plain(context.title ?? "");
  let callouts = 0;
  let titled = false;
  const visit = (node: unknown, inAccordion = false): void => {
    if (Array.isArray(node)) return node.forEach((child) => visit(child, inAccordion));
    if (!isElement(node)) return;
    const p = node.props;
    const words = (key: string) => (typeof p[key] === "string" ? (p[key] as string) : "");
    switch (node.typeName) {
      case "Callout":
      case "TextCallout": {
        callouts++;
        const heading = words("title");
        if (heading.length > LONG_VERDICT) warnings.push(`The ${node.typeName} title "${opening(heading)}" runs ${heading.length} characters: a verdict's title is a few words. Put the rest in its description.`);
        break;
      }
      case "MetricIndicatorInline":
      case "MetricIndicatorWithStrikethrough": {
        const note = words("subtext");
        if (note.length > LONG_NOTE) warnings.push(`The figure "${String(p.value)}" has a note of ${note.length} characters ("${opening(note)}"): a figure's note is a label of one to three words. Say the rest in the Callout or a Table.`);
        break;
      }
      case "TextContent":
      case "MarkDownRenderer": {
        const text = words("text") || words("textMarkdown");
        if (node.typeName === "TextContent" && !titled && title && plain(text) === title) {
          titled = true;
          warnings.push(`The TextContent "${opening(text)}" repeats the output's title, which its header already shows: remove it.`);
        }
        if (!inAccordion && text.length > LONG_TEXT)
          warnings.push(`The ${node.typeName} "${opening(text)}" runs ${text.length} characters: an output is looked at, not read. Cut it to a sentence or two, or fold it in an Accordion.`);
        if (MARKDOWN_IMAGE.test(text)) warnings.push(`The ${node.typeName} "${opening(text)}" holds a picture from a web address, which is not shown: use Image(alt, path) with a file on this machine.`);
        break;
      }
      case "CardHeader":
      case "InlineHeader": {
        const heading = words("title") || words("heading");
        if (!titled && title && plain(heading) === title) {
          titled = true;
          warnings.push(`The ${node.typeName} "${opening(heading)}" repeats the output's title, which its header already shows: remove it.`);
        }
        break;
      }
      case "Image": {
        const src = words("src").trim();
        const alt = words("alt");
        const named = `The Image "${opening(alt || src)}"`;
        if (/[\\\u0000-\u001f]/.test(src))
          warnings.push(`${named} has a backslash in its path "${opening(src)}": in a string \\n and \\t are escapes, so D:\\new\\tmp.png breaks. Write the path with forward slashes (D:/shots/home.png).`);
        else if (/^https?:\/\//i.test(src)) warnings.push(`${named} is a web address, which is not shown: use a file on this machine, written in full, with forward slashes (D:/shots/home.png).`);
        else if (!LOCAL_PATH.test(src)) warnings.push(`${named} has the path "${opening(src)}", which is not an absolute path on a local drive: write it in full, with forward slashes (D:/shots/home.png).`);
        else if (!IMAGE_FILE.test(src)) warnings.push(`${named} points to a file that is not a png, jpg, jpeg, webp or gif image (SVG is not shown): it will show a placeholder.`);
        if (!alt.trim()) warnings.push(`${named} has no alt text: say what the picture shows.`);
        break;
      }
      case "Table": {
        const cols = list(p.columns).filter(isElement);
        if (cols.length > MANY_COLUMNS) warnings.push(`A Table of ${cols.length} columns crowds the output and may scroll sideways: keep five, and fold the rest into an Accordion or a Tab.`);
        for (const col of cols) {
          const cells = list(col.props.data).filter((cell) => typeof cell === "string" && cell.trim() !== "") as string[];
          if (cells.length > 0 && cells.every((cell) => STATUS_WORDS.has(cell.trim().toLowerCase())))
            warnings.push(`The Table column "${opening(String(col.props.label ?? ""))}" holds status words (${opening(cells[0])}…): make each a Tag, as Tag("Passed", "success"), so a status reads at a glance.`);
        }
        break;
      }
      case "BarChart": {
        const named = words("title");
        const bars = count(p.labels);
        if (bars > 0 && bars < FEW_BARS) warnings.push(`The BarChart${named ? ` "${opening(named)}"` : ""} has ${bars} bar${bars === 1 ? "" : "s"}: show ${bars === 1 ? "it as a MetricIndicatorInline" : "them as MetricIndicatorInline figures in a row Stack"}, or a Progress for a share of a limit.`);
        if (count(p.series) > MANY_SERIES) warnings.push(`The BarChart has ${count(p.series)} series: keep the four that matter, or split them into two charts.`);
        break;
      }
      case "LineChart":
      case "AreaChart":
        if (count(p.series) > MANY_SERIES) warnings.push(`The ${node.typeName} has ${count(p.series)} series: keep the four that matter, or split them into two charts.`);
        break;
      case "SingleStackedBarChart":
      case "PieChart":
        if (count(p.values) > MANY_PARTS) warnings.push(`The ${node.typeName} has ${count(p.values)} parts: fold the smallest into "Other", or compare them in a BarChart.`);
        break;
      case "Stack": {
        const items = list(p.children);
        const figures = items.filter(isFigure).length;
        if (p.direction === "row" && figures > MANY_FIGURES) warnings.push(`A row of ${figures} figures: keep two to four headline figures; put the rest in a Table, or a SingleStackedBarChart when they add up to a whole.`);
        const open = items.filter((child) => isElement(child) && child.typeName === "Card").length;
        if (open > MANY_CARDS) warnings.push(`${open} Cards one under another: put them in Tabs, one TabItem each, or fold the details in an Accordion.`);
        break;
      }
    }
    const folded = inAccordion || node.typeName === "Accordion";
    for (const value of Object.values(p)) if (typeof value === "object" && value !== null) visit(value, folded);
  };
  visit(root);
  const images = imagesShown(root);
  if (images > MANY_IMAGES) warnings.push(`${images} Images shown at once: show the ${MANY_IMAGES} that matter, or put the rest behind Tabs (one TabItem each) or an Accordion.`);
  if (callouts > MANY_CALLOUTS) warnings.push(`${callouts} Callouts: when everything stands out, nothing does. Keep one verdict, two at most; make the rest Tags in a Table.`);
  return warnings.slice(0, MAX_WARNINGS);
}
