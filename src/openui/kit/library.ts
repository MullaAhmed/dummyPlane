import { createLibrary, defineComponent, type ComponentGroup, type DefinedComponent } from "@openuidev/react-lang";
import { Callout as KitCallout } from "@openuidev/react-ui/Callout";
import { openuiComponentGroups, openuiLibrary } from "@openuidev/react-ui/genui-lib";
import { createElement } from "react";
import { z } from "zod/v4";
import { Accordion } from "./overrides/Accordion";
import { Button } from "./overrides/Button";
import { AccordionItem, TabItem } from "./overrides/Items";
import { Image } from "./overrides/Image";
import { CodeBlock } from "./overrides/CodeBlock";
import { Markdown, MarkDownRenderer } from "./overrides/MarkDownRenderer";
import { Progress } from "./overrides/Progress";
import { SingleStackedBarChart } from "./overrides/SplitBar";
import { Steps, StepsItem } from "./overrides/Steps";
import { Table } from "./overrides/Table";

/**
 * dummyPlane's OpenUI library: OpenUI's own kit (`openuiLibrary`) less what an
 * output must not do, with a few components made ours (cards B1 to B4 of the
 * output-nodes plan, §2.2). Everything that draws is the kit's; this file
 * says which of it an agent may use, and in which words.
 *
 * Nothing in an output runs by itself and nothing is typed into it: the forms,
 * `$variables`, Query and Mutation, the Modal that needs them, the Carousel
 * that hides content sideways, and every part that takes a picture from a URL
 * (the CSP allows none) are removed. A removed name is refused, with its name,
 * by `./check.ts`.
 */

/** The 28 components of the kit that dummyPlane does not offer. */
export const REMOVED_NAMES: readonly string[] = [
  // The nineteen form components and the editable table, which is a form.
  "Form", "FormControl", "Label", "Input", "TextArea", "Select", "SelectItem", "DatePicker", "Slider",
  "CheckBoxGroup", "CheckBoxItem", "RadioGroup", "RadioItem", "SwitchGroup", "SwitchItem",
  "Chips", "ChipItem", "OptionCards", "OptionCard", "EditableTable",
  // Needs $state; hides content sideways in a narrow node.
  "Modal", "Carousel",
  // Pictures from URLs, which the CSP blocks (`img-src 'self' data: blob:`).
  "ImageBlock", "ImageGallery", "ImageText", "ImageTextLarge", "VisualCardBlock", "VisualCardItem",
];

const kit = openuiLibrary.components;

const TAG_VARIANTS = z.enum(["neutral", "info", "success", "warning", "danger"]);

/**
 * `Tag(text, variant?, icon?, size?)`: the kit puts the variant fourth
 * (`Tag("Passed", null, null, "success")`), but a status is the common case.
 * The props are the kit's, so it draws it.
 */
const Tag = defineComponent({
  name: "Tag",
  description: 'A short status word on its variant\'s tint: neutral, info, success, warning or danger. Tag("Passed", "success"). One per row in a table cell: a status is a Tag.',
  props: z.object({ text: z.string(), variant: TAG_VARIANTS.optional(), icon: z.optional(kit.Icon.ref), size: z.enum(["sm", "md", "lg"]).optional() }),
  component: kit.Tag.component,
});

/** Agents write `412`, not `"412"`: the kit refused the number and dropped the component. */
const figure = z.union([z.string(), z.number()]);
const trend = z.object({ direction: z.enum(["up", "down"]), value: z.number() });
const asText = (value: unknown) => (typeof value === "number" ? String(value) : value);

const MetricIndicatorInline = defineComponent({
  name: "MetricIndicatorInline",
  description: kit.MetricIndicatorInline.description,
  props: z.object({ value: figure, subtext: z.string().optional(), trend: trend.optional() }),
  component: (context) => kit.MetricIndicatorInline.component({ ...context, props: { ...context.props, value: asText(context.props.value) } }),
});

const MetricIndicatorWithStrikethrough = defineComponent({
  name: "MetricIndicatorWithStrikethrough",
  description: kit.MetricIndicatorWithStrikethrough.description,
  props: z.object({ value: figure, subtext: z.string().optional(), previousValue: figure.optional(), trend: trend.optional() }),
  component: (context) =>
    kit.MetricIndicatorWithStrikethrough.component({ ...context, props: { ...context.props, value: asText(context.props.value), previousValue: asText(context.props.previousValue) } }),
});

/**
 * `Callout(variant, title, description)` without the kit's reactive `visible`
 * (which invites `$variables`), `error` and `danger` both drawn as the danger
 * look: the kit draws `error` as a warning.
 */
const Callout = defineComponent({
  name: "Callout",
  description: "A note that stands out, the verdict or what needs the user: variant info, success, warning, error or neutral, a title, and a description (inline Markdown). One or two per output.",
  props: z.object({ variant: z.enum(["info", "success", "warning", "error", "danger", "neutral"]), title: z.string(), description: z.string() }),
  component: ({ props }) =>
    createElement(KitCallout, {
      variant: props.variant === "error" ? "danger" : props.variant,
      title: props.title,
      description: createElement(Markdown, { text: props.description }),
    }),
});

/** What dummyPlane draws itself, by name, in place of the kit's. */
export const OVERRIDES: DefinedComponent<any>[] = [Tag, MetricIndicatorInline, MetricIndicatorWithStrikethrough, Callout, Table, MarkDownRenderer, CodeBlock, Steps, StepsItem, TabItem, Accordion, AccordionItem, Image, Button, SingleStackedBarChart];

/** What a component group tells an agent, in dummyPlane's words: the kit's own notes teach forms and `$state`. */
const NOTES: Record<string, string[]> = {
  Layout: [
    '- For grid-like layouts, use Stack with direction "row" and wrap set to true.',
    '- Prefer justify "start" (or omit justify) with wrap=true for stable columns instead of uneven gutters.',
    "- Use nested Stacks when you need explicit rows and sections.",
    "- Tabs are for the groups of one report, Accordion for details the answer does not need.",
  ],
  Content: [
    "- InlineHeader is a compact heading + description pair for labelling a block (lighter than CardHeader).",
    '- Use Cards to group related facts or sections. Stack with direction "row" for side-by-side layouts.',
  ],
  Tables: [
    '- Table is COLUMN-oriented: Table([Col("Label", dataArray), Col("Count", countArray, "number")]).',
    '- Col data can be component arrays for styled cells: Col("Status", [Tag("Passed", "success"), Tag("Failed", "danger")]).',
  ],
  "Charts (2D)": [
    '- Charts accept column arrays: LineChart(labels, [Series("Name", values)]).',
    "- Use Cards to wrap charts with CardHeader for titled sections.",
    "- Several views of one dataset: Tabs.",
  ],
  "Charts (1D)": ["- PieChart and SingleStackedBarChart need NUMBERS, one per label."],
  Buttons: ["- Icon renders a lucide icon by kebab-case name; it is also used as the icon of IconButton and IconText."],
  "Data Display": [
    '- Tag(text, variant, icon, size): a status is a Tag, its variant the tone: Tag("Failed", "danger").',
    "- EntityList is a compact two-column list of { left, right } rows (e.g. name / value). size='default' also supports a header and footer row; size='small' does not.",
    "- ListBlock is a numbered list of ListItem references. An action on ListItem is optional.",
  ],
  Cards: [
    "- Card blocks lay out 2+ items in a responsive grid. Every item in a block must have the same structure.",
    "- SnippetCardItem: small card with lhs (IconText) and optional rhs (Text | BoldText), good for key/value facts.",
    "- OverviewCardItem: small card with top (IconText | Text) and optional bottom MetricIndicatorInline, good for KPIs.",
    "- ContextCardItem: medium card with a title (string or Tag) and body text, good for summaries.",
    "- Text / BoldText / IconText / MetricIndicator* are the inline building blocks used INSIDE card items; do not place them directly in the root Card.",
  ],
};

const extended = openuiLibrary.extend({ components: { remove: [...REMOVED_NAMES], override: OVERRIDES, add: [{ component: Progress, slots: ["Card.children"] }] } });

/** The groups the prompt lists: the kit's, less the removed names and the groups left empty, with our notes. */
const groups: ComponentGroup[] = openuiComponentGroups
  .map((group) => ({ ...group, components: group.components.filter((name) => name in extended.components), notes: NOTES[group.name] }))
  .filter((group) => group.components.length > 0);

/** Two kit descriptions still name a component that is removed (ImageText): said without it. */
const DESCRIPTIONS: Record<string, string> = {
  SnippetCardItem: "One row-style snippet card: a label on the left (IconText) and an optional value on the right (Text or BoldText).",
  OverviewCardItem: "One overview card: a heading slot at the top (IconText or Text) and an optional MetricIndicatorInline at the bottom.",
};
const components = Object.values(extended.components).map((component) => (component.name in DESCRIPTIONS ? { ...component, description: DESCRIPTIONS[component.name] } : component));

/**
 * Rebuilt with `createLibrary` on the cleaned groups: `extend` removes the
 * components from the groups but leaves their notes, which still taught forms
 * and `$state` (22,398 characters of prompt, against 19,979 here).
 */
export const kitLibrary = createLibrary({ components, componentGroups: groups, root: "Stack" });

/** Every component's name, as an agent writes it. */
export const KIT_NAMES: readonly string[] = Object.keys(kitLibrary.components);
