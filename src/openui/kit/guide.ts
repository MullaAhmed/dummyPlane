import SKILL from "../skill/SKILL.md?raw";
import { KIT_NAMES, kitLibrary } from "./library";

/**
 * What output_guide answers (card D2 of the output-nodes
 * plan, §2.8): a compact syntax section dummyPlane writes from the library,
 * then the design rules of `./SKILL.md`. Not the kit's own `prompt()`, which
 * even with its notes cleaned runs about 20,000 characters, longer than the
 * whole guide may be, and is written for chat and forms.
 *
 * `kitGuide()` is what the output_guide tool answers (`@/mcp/nodeTools`). The design rules are `../skill/SKILL.md`, a path the agents' prompts cite.
 */

type Group = { name: string; components: [name: string, purpose: string][] };

/** The components the guide teaches, by job, each with a purpose of twelve words or fewer; every other component of the library still draws. */
export const TAUGHT: readonly Group[] = [
  {
    name: "Layout",
    components: [
      ["Stack", "Lays children out; the usual root. Wrap a row of figures."],
      ["Card", "A titled, bordered group: a CardHeader, then content."],
      ["CardHeader", "A Card's title and subtitle."],
      ["Tabs", "Groups of one report, one shown at a time."],
      ["TabItem", "One tab: an id, its label with the count, its content."],
      ["Accordion", "Folds details the answer does not need."],
      ["AccordionItem", "One folded section: an id, its title, its content."],
      ["InlineHeader", "A label above a block, such as a chart's title."],
      ["Separator", "A rule between groups that have nothing to do with each other."],
    ],
  },
  {
    name: "Text",
    components: [
      ["TextContent", "One or two sentences, with inline Markdown."],
      ["MarkDownRenderer", "Longer Markdown: lists, tables, fences. Fold it in an Accordion."],
      ["Callout", "The verdict, drawn as the headline: a short title, then a sentence."],
      ["TextCallout", "A one-line verdict with no title."],
    ],
  },
  {
    name: "Data",
    components: [
      ["Table", "A sortable table; the first Col names the row. Folds past 10."],
      ["Col", "One column: its label and its cells (text, numbers, Tags)."],
      ["Tag", "A status word on its tint: a status is a Tag."],
      ["TagBlock", "A row of plain labels."],
      ["MetricIndicatorInline", "A headline figure as a tile: value, a short note, a trend."],
      ["MetricIndicatorWithStrikethrough", "A headline figure with its previous value struck through."],
      ["Steps", "A plan, progress or a checklist."],
      ["StepsItem", "One step: its title, its details, its status."],
      ["EntityList", "Facts about one thing, one row each."],
      ["Progress", "A ratio against its limit, with a label."],
    ],
  },
  {
    name: "Charts",
    components: [
      ["BarChart", "Named amounts, three bars or more, one Series each."],
      ["HorizontalBarChart", "Named amounts as a ranked list, a figure at each bar's end."],
      ["LineChart", "A trend over labels in order, four Series at most."],
      ["AreaChart", "A trend, filled."],
      ["Series", "One series: its name and its values."],
      ["SingleStackedBarChart", "Parts of a whole in one bar; tones for states."],
    ],
  },
  {
    name: "Code, pictures and actions",
    components: [
      ["CodeBlock", "Code, copyable, highlighted; language diff colours + and - lines."],
      ["Image", "A picture saved on this machine, as a thumbnail the user enlarges."],
      ["Button", "A follow-up (types into your terminal) or a link (opens the browser)."],
      ["Buttons", "Several Buttons side by side."],
    ],
  },
];

/** The names the guide teaches: the short list a tool description and the job table draw from. */
export const TAUGHT_NAMES: readonly string[] = TAUGHT.flatMap((group) => group.components.map(([name]) => name));

type Schema = { type?: string | string[]; enum?: unknown[]; items?: Schema; $ref?: string; anyOf?: Schema[]; properties?: Record<string, Schema>; required?: string[] };

/** A prop's type as a short word: nothing for a string, the choices for an enum, the item for an array. */
function typeOf(schema: Schema | undefined): string {
  if (!schema) return "any";
  if (schema.enum) return schema.enum.map((choice) => `"${String(choice)}"`).join("|");
  if (schema.$ref) return schema.$ref.split("/").pop()!;
  if (schema.anyOf) return schema.anyOf.length > 3 ? "component" : schema.anyOf.map(typeOf).join(" | ");
  if (schema.type === "array") return `[${typeOf(schema.items) === "any" ? "any" : typeOf(schema.items)}]`;
  if (schema.type === "object") return schema.properties ? `{${Object.entries(schema.properties).map(([key, value]) => (typeOf(value) === "string" ? key : `${key}: ${typeOf(value)}`)).join(", ")}}` : "object";
  if (schema.type === "string") return "string";
  return Array.isArray(schema.type) ? schema.type.join("|") : (schema.type ?? "any");
}

/** What the guide leaves out of a signature: a pair of props that only make it longer. They still work. */
const LEFT_OUT: Record<string, string[]> = { EntityList: ["header", "footer"] };

/** `Name(prop, prop?: "choice"|"choice", …)`: the library's own order, which is how the arguments are read. */
export function signatureOf(name: string): string {
  const def = (kitLibrary.toJSONSchema() as { $defs?: Record<string, Schema> }).$defs?.[name];
  if (!def) throw new Error(`guide: ${name} is not a component of the kit`);
  const required = new Set(def.required ?? []);
  const props = Object.entries(def.properties ?? {}).filter(([key]) => !LEFT_OUT[name]?.includes(key)).map(([key, value]) => {
    const type = typeOf(value);
    return `${key}${required.has(key) ? "" : "?"}${type === "string" ? "" : `: ${type}`}`;
  });
  return `${name}(${props.join(", ")})`;
}

/** The syntax of OpenUI Lang and the components, written from the library: the part of the guide that says how to write. */
export function kitSyntax(): string {
  const lines = [
    "You show results to the user in dummyPlane with show_output, written in OpenUI Lang. dummyPlane draws it in an output node beside your terminal, with OpenUI's own components, in the app's palette. The syntax and the components come first; the design rules after them say what to build.",
    "",
    "## Syntax",
    "",
    "- One statement per line: `name = Component(args…)`. The first is `root = …`, usually `root = Stack([…])`.",
    "- Arguments are positional, in the order of the signatures below. `null` skips an optional argument you do not give: `Tag(\"Passed\", null, null, \"sm\")`.",
    "- Strings are double-quoted (write \\n for a line break inside text). Numbers, `true` and `false` as written, arrays `[a, b]`, objects `{key: value}`.",
    "- A name defined on one line may be used on another, before or after: `root = Stack([verdict, table])`.",
    "- Actions: `@ToAssistant(\"a message\")` types the message into your terminal when the user clicks; `@OpenUrl(\"https://…\")` opens the browser.",
    "",
    "## Components",
  ];
  for (const group of TAUGHT) {
    lines.push("", `### ${group.name}`, "");
    for (const [name, purpose] of group.components) lines.push(`- \`${signatureOf(name)}\`: ${purpose}`);
  }
  const rest = KIT_NAMES.filter((name) => !TAUGHT_NAMES.includes(name));
  lines.push(
    "",
    `Also available, with the kit's own signatures: ${rest.join(", ")}.`,
    "",
    "## Rules",
    "",
    "- Figures, Tags, Buttons, Accordions and Cards sit in a Stack, not straight in a Card; a Tab or an Accordion section holds anything.",
    "- A figure is a number or a string for MetricIndicatorInline; in TextContent it is a string.",
    "- No variables, Query, Mutation or forms, and no action but the two above: output is read-only.",
    "- show_output answers with the errors to fix, if any, and with warnings on what will read badly; call it again with the whole program. A call without output updates your latest output in place; pass output (the id it gave) to update that one, or new: true to show another one beside it.",
  );
  return lines.join("\n");
}

/** The design rules (`../skill/SKILL.md`), without the front matter that makes the file a skill; Git may check it out with CRLF. */
export const KIT_SKILL = SKILL.replace(/\r\n/g, "\n")
  .replace(/^---\n[\s\S]*?\n---\n+/, "")
  .trim();

/** What output_guide answers: the syntax and the signatures, then the rules that say what to build with them. */
export function kitGuide(): string {
  return `${kitSyntax()}\n\n${KIT_SKILL}\n`;
}
