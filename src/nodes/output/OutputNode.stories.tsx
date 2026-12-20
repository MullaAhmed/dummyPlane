import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { LONG_TEXT, withFixtures } from "@sb/fixtures";
import { NodeBox, nodeRecord, seedRecords } from "@sb/fixtures/nodes";
import { BROKEN_UI, MARKDOWN_UI, REPORT_UI, verdictUi } from "@sb/fixtures/nodes-outputs";
import { canvasStore } from "@/canvas/canvasStore";
import { OutputNode } from "./OutputNode";

const output = (ui: string, { title = "Test run", sender = true, selected = false, zoom = undefined as number | undefined } = {}) =>
  withFixtures({
    agents: sender ? [{ id: "on-hulk", name: "Hulk", state: "working" }] : [],
    apply: () => {
      seedRecords({ "out-1": nodeRecord("output", { title, ui, source: "on-hulk", updatedAt: Date.now() - 3 * 60_000, zoom }) });
      if (selected) canvasStore.setState((s) => ({ view: { ...s.view, selectedIds: ["out-1"] } }));
    },
  });

const size = (width = 560, height = 520) => ({
  render: () => (
    <NodeBox width={width} height={height}>
      <OutputNode nodeId="out-1" />
    </NodeBox>
  ),
});

const meta = {
  title: "Nodes/Output/OutputNode",
  component: OutputNode,
  args: { nodeId: "out-1" },
  ...size(),
  parameters: { ...output(REPORT_UI), docs: { story: { height: "600px" } } },
} satisfies Meta<typeof OutputNode>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A report: verdict first (its mark in the header), figures, tabs with a Tag table, a follow-up button. */
export const Report: Story = { ...size(640, 560) };
/** Good news. */
export const Success: Story = { parameters: output(verdictUi("success", "All checks pass")) };
/** A warning. */
export const Warning: Story = { parameters: output(verdictUi("warning", "Coverage dropped")) };
/** News that needs the user. */
export const Danger: Story = { parameters: output(verdictUi("danger", "The build failed")) };
/** A note: the panel mark stays. */
export const Info: Story = { parameters: output(verdictUi("info", "Waiting on your call")) };
/** An output in Markdown. */
export const Markdown: Story = { parameters: output(MARKDOWN_UI, { title: "Notes" }) };
/** Nothing in it. */
export const Empty: Story = { ...size(560, 200), parameters: output("", { title: "Empty output" }) };
/** A program that does not read: what parsed, then "Show source". */
export const Broken: Story = { parameters: output(BROKEN_UI, { title: "Broken output" }) };
/** Its agent's terminal is closed: its Buttons are disabled. */
export const SenderGone: Story = { ...size(640, 560), parameters: output(REPORT_UI, { sender: false }) };
/** A long title gives way to the mark, the sender first. */
export const LongTitle: Story = { parameters: output(verdictUi("success", "All checks pass"), { title: LONG_TEXT }) };
/** A narrow node: the table folds, and the header's zoom gives the title its room ("⋯" still has it). */
export const Narrow: Story = { ...size(340, 560), parameters: output(REPORT_UI) };
/** Selected. */
export const Selected: Story = { parameters: output(REPORT_UI, { selected: true }) };
/** "⋯" open: show the source, copy it, copy the link, and the zoom. */
export const Menu: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: /more/i }));
  },
};
/** Its content at 150%: laid out again in the narrower room, the header says so. */
export const ZoomedIn: Story = { ...size(640, 560), parameters: output(REPORT_UI, { zoom: 1.5 }) };
/** At 50%: the content spreads into the wider room. */
export const ZoomedOut: Story = { ...size(640, 560), parameters: output(REPORT_UI, { zoom: 0.5 }) };
/** A narrow node at 150%: "⋯" is the way back to 100%. */
export const NarrowZoomedMenu: Story = {
  ...size(340, 560),
  parameters: output(REPORT_UI, { zoom: 1.5 }),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: /more/i }));
  },
};

/* The empty and the broken output in Calm and over a picture (Report above follows the toolbar's). */
/** Empty, Calm. */
export const EmptyCalm: Story = { ...Empty, globals: { palette: "calm" } };
/** Empty, over a picture: a frosted pane. */
export const EmptyOverPicture: Story = { ...Empty, globals: { ground: "aurora" } };
/** Broken, Calm. */
export const BrokenCalm: Story = { ...Broken, globals: { palette: "calm" } };
/** Broken, over a picture. */
export const BrokenOverPicture: Story = { ...Broken, globals: { ground: "aurora" } };
/** The report in Calm. */
export const ReportCalm: Story = { ...Report, globals: { palette: "calm" } };
/** The report over a picture. */
export const ReportOverPicture: Story = { ...Report, globals: { ground: "aurora" } };
