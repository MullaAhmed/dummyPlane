import type { Meta, StoryObj } from "@storybook/react-vite";
import { BROKEN_UI, MARKDOWN_UI, REPORT_UI, verdictUi } from "@sb/fixtures/nodes-outputs";
import { OutputBlock } from "./OutputBlock";
import type { OutputDoors, ShownOutput } from "./shown";

const nothing = () => undefined;
const doors: OutputDoors = { send: nothing, openTab: nothing, showOnCanvas: nothing, link: nothing };
const state = (ui: string, more: Partial<ShownOutput> = {}): ShownOutput => ({ title: "Test run", ui, updated: "Updated 14:20", sent: [], hears: true, ...more });

const meta = {
  title: "Chat/OutputBlock",
  component: OutputBlock,
  tags: ["autodocs"],
  args: { view: { id: "out-1", title: "Test run", state: state(REPORT_UI) }, doors },
  decorators: [
    (Story) => (
      <div style={{ width: "min(728px, 100%)" }}>
        <Story />
      </div>
    ),
  ],
  parameters: { docs: { story: { height: "620px" } } },
} satisfies Meta<typeof OutputBlock>;
export default meta;
type Story = StoryObj<typeof meta>;

/** A report where its agent showed it: the node's head in one line, then what the node draws. */
export const Report: Story = {};
/** Shown by another agent than the chat's own: its name stands beside the title. */
export const FromAnother: Story = { args: { view: { id: "out-2", title: "Checks", state: state(verdictUi("success", "All checks pass"), { title: "Checks", from: "From Thor" }) } } };
/** Markdown. */
export const Markdown: Story = { args: { view: { id: "out-3", title: "Notes", state: state(MARKDOWN_UI, { title: "Notes" }) } } };
/** A program that does not read whole: what parsed, then "Show source". */
export const Broken: Story = { args: { view: { id: "out-4", title: "Broken output", state: state(BROKEN_UI) } } };
/** Taller than a conversation holds: cut, with a button that shows it whole. */
export const Long: Story = { args: { view: { id: "out-5", title: "Long", state: state(Array.from({ length: 40 }, (_, i) => `${i + 1}. A line of a long report.`).join("\n"), { title: "Long" }) } } };
/** Not told yet: its title alone. */
export const Waiting: Story = { args: { view: { id: "out-6", title: "Test run", state: null } } };
/** Its node was deleted. */
export const Gone: Story = { args: { view: { id: "out-7", title: "Test run", state: { gone: true } } } };
/** In a paired browser: drawn from the chat, its buttons off. */
export const InABrowser: Story = { args: { view: { id: "out-8", title: "Test run", state: state(REPORT_UI, { hears: false, updated: undefined }), asShown: true }, doors: { link: nothing } } };
