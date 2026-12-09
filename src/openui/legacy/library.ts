import { createLibrary, defineComponent } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { TONES } from "../tones";

/**
 * The old ("v1") OpenUI library of dummyPlane, as schemas only (card C1 of the
 * output-nodes plan): 23 components, moved verbatim from `../library.tsx`,
 * where they stay drawn until card E1. It is what reads an output written
 * before the kit (`./toKit.ts` turns it into a program of the kit) and what
 * tells an old program from a new one (`./version.ts`). Nothing here draws.
 */

/** Any component of this library, for a container's children: set below, once every component exists. */
let child: z.ZodType = z.unknown();
const children = () => z.array(z.lazy(() => child));
const gap = z.enum(["sm", "md", "lg"]);
const tone = z.enum(TONES);
/** A table cell: words, a number, a blank, or a component (a Badge for a status). */
const cell = z.union([z.string(), z.number(), z.null(), z.lazy(() => child)]);

const none = () => null;
const component = <T extends z.ZodObject>(name: string, props: T) => defineComponent({ name, description: name, props, component: none });

const Stack = component("Stack", z.object({ children: children(), gap: gap.optional() }));
const Row = component("Row", z.object({ children: children(), gap: gap.optional() }));
const Card = component("Card", z.object({ title: z.string(), children: children(), collapsed: z.boolean().optional() }));
const Tab = component("Tab", z.object({ label: z.string(), children: children(), count: z.union([z.string(), z.number()]).optional() }));
const Tabs = component("Tabs", z.object({ tabs: z.array(Tab.ref) }));
const Heading = component("Heading", z.object({ text: z.string(), level: z.number().optional() }));
const Text = component("Text", z.object({ text: z.string(), tone: z.enum(["default", "muted"]).optional() }));
const Markdown = component("Markdown", z.object({ text: z.string() }));
const List = component("List", z.object({ items: z.array(z.string()), ordered: z.boolean().optional() }));
const Table = component("Table", z.object({ columns: z.array(z.string()), rows: z.array(z.array(cell)) }));
const KeyValue = component("KeyValue", z.object({ items: z.array(z.object({ label: z.string(), value: z.union([z.string(), z.number()]) })) }));
const Stat = component("Stat", z.object({ label: z.string(), value: z.union([z.string(), z.number()]), delta: z.string().optional(), tone: tone.optional() }));
const Parts = component("Breakdown", z.object({ items: z.array(z.object({ label: z.string(), value: z.number(), tone: tone.optional() })), title: z.string().optional() }));
const Badge = component("Badge", z.object({ text: z.string(), tone: tone.optional() }));
const Callout = component("Callout", z.object({ tone, text: z.string(), title: z.string().optional() }));
const Code = component("Code", z.object({ code: z.string(), language: z.string().optional() }));
const Progress = component("Progress", z.object({ value: z.number(), max: z.number().optional(), label: z.string().optional(), tone: tone.optional() }));
const Link = component("Link", z.object({ label: z.string(), url: z.string() }));
const Img = component("Image", z.object({ path: z.string(), alt: z.string(), caption: z.string().optional(), width: z.number().optional() }));
const Divider = component("Divider", z.object({}));
const Bars = component("BarChart", z.object({ labels: z.array(z.string()), values: z.array(z.number()), title: z.string().optional() }));
const Lines = component("LineChart", z.object({ labels: z.array(z.string()), series: z.array(z.object({ name: z.string(), values: z.array(z.number()) })), title: z.string().optional() }));
const Button = component("Button", z.object({ label: z.string(), message: z.string() }));

const COMPONENTS = [Stack, Row, Card, Tabs, Tab, Heading, Text, Markdown, List, Table, KeyValue, Stat, Parts, Badge, Callout, Code, Progress, Link, Img, Divider, Bars, Lines, Button];

child = z.union(COMPONENTS.map((c) => c.ref) as unknown as [z.ZodType, z.ZodType, ...z.ZodType[]]);

/** Every component's name, as an agent wrote it. */
export const LEGACY_NAMES: readonly string[] = COMPONENTS.map((c) => c.name);

export const legacyLibrary = createLibrary({ components: COMPONENTS, root: "Stack" });
