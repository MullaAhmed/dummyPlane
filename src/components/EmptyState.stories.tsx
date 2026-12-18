import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT } from "@sb/fixtures";
import { EmptyState } from "./EmptyState";

const meta = {
  title: "Primitives/EmptyState",
  component: EmptyState,
  args: { children: "Nothing to show yet.", place: "pane", grace: false },
  argTypes: { place: { control: "inline-radio", options: ["pane", "list"] } },
  // A panel of its own: the `pane` place centres the line in what is left of it.
  render: (args) => (
    <div className="flex h-56 w-80 flex-col rounded-lg border border-dp-line bg-dp-surface">
      <EmptyState {...args} />
    </div>
  ),
} satisfies Meta<typeof EmptyState>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A pane with nothing to show: centred. */
export const Empty: Story = {};

/** Still reading: it keeps its place, empty, for 150 ms, then speaks (`grace`), so a quick answer shows no flash. */
export const Loading: Story = { args: { children: "Reading…", grace: true } };

/** Nothing picked. */
export const NothingPicked: Story = { args: { children: "Pick a commit to see its changes." } };

/** A line among a list's rows (`place="list"`), not a pane. */
export const InAList: Story = {
  args: { place: "list", children: "No note yet." },
  render: (args) => (
    <div className="w-80 rounded-lg border border-dp-line bg-dp-surface py-1 text-(length:--text-ui) text-dp-text">
      <div className="px-3 py-1.5">Decisions</div>
      <div className="px-3 py-1.5">Release steps</div>
      <EmptyState {...args} />
    </div>
  ),
};

/** A sentence far too long wraps inside its pane. */
export const LongText: Story = { args: { children: LONG_TEXT } };
