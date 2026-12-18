import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { bootStore } from "./boot";
import { BootCard } from "./BootCard";

const booting = (chunks: string[]) => withFixtures({ apply: () => bootStore.setState({ boots: { bc: { token: 1, chunks } } }) });

const meta = {
  title: "Nodes/Terminal/BootCard",
  component: BootCard,
  args: { nodeId: "bc", agent: "claude" },
  render: (args) => (
    <div className="relative h-28 w-[560px] rounded-xl bg-dp-terminal">
      <BootCard {...args} />
    </div>
  ),
  parameters: { ...booting([]), docs: { story: { height: "180px" } } },
} satisfies Meta<typeof BootCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Claude starting (shown after a short grace). */
export const Starting: Story = {};
/** What was typed meanwhile is shown, kept until the prompt is up. */
export const Kept: Story = { parameters: booting(["fix the tests", "\r", "then commit"]) };
/** Another CLI's name. */
export const Codex: Story = { args: { agent: "codex" } };
