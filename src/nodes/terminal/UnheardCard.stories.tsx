import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import type { GuardFault } from "@/ipc/activity";
import { agentUnheardStore } from "@/store/agentUnheard";
import { UnheardCard } from "./UnheardCard";

const saying = (why: GuardFault) => withFixtures({ apply: () => agentUnheardStore.setState({ nodes: { uc: why } }) });

const meta = {
  title: "Nodes/Terminal/UnheardCard",
  component: UnheardCard,
  args: { nodeId: "uc", className: "absolute inset-x-3 top-3 z-10" },
  render: (args) => (
    <div className="relative h-32 w-[560px] rounded-xl bg-dp-terminal">
      <UnheardCard {...args} />
    </div>
  ),
  parameters: { ...saying("unheard"), docs: { story: { height: "180px" } } },
} satisfies Meta<typeof UnheardCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A Claude terminal whose delete question does not reach dummyPlane. */
export const Unheard: Story = {};
/** A Codex whose version is not yet seen to take the delete check. */
export const CodexUnchecked: Story = { parameters: saying("codexUnchecked") };
/** The check of deletes in Codex terminals is off in Settings. */
export const CodexOff: Story = { parameters: saying("codexOff") };
/** A Codex the user typed in a shell. */
export const CodexByHand: Story = { parameters: saying("codexByHand") };
/** dummyPlane's local server did not start: the terminal runs without its check. */
export const CodexNotGiven: Story = { parameters: saying("codexNotGiven") };
