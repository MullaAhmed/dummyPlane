import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/Accordion",
  parameters: { docs: { story: { height: "360px" } } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Folded sections: titles only. */
export const Closed: Story = program(`root = Stack([Accordion([AccordionItem("a", "Slowest files", [bars]), AccordionItem("b", "Full log", [log])])])
bars = BarChart(["legibility", "focus", "motion"], [Series("Time, ms", [4210, 2890, 1900])])
log = CodeBlock("sh", "$ vitest run\\n409 passed, 3 failed")`);
/** Long titles wrap. */
export const LongTitles: Story = program(`root = Stack([Accordion([AccordionItem("a", "Everything the run touched while it reworked the sign-in flow from the endpoints to the page", [TextContent("Six files.")])])])`, 320);
