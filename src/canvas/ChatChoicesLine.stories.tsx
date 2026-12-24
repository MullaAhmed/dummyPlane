import type { Meta, StoryObj } from "@storybook/react-vite";
import { InPanel } from "@sb/fixtures/canvasViews";
import { ChatChoicesView } from "./ChatChoicesLine";

const meta = {
  title: "Canvas/ChatChoicesLine",
  component: ChatChoicesView,
  args: { state: undefined, pending: true, works: false, offline: false, take: () => {} },
  render: (args) => (
    <InPanel width={336}>
      <ChatChoicesView {...args} />
    </InPanel>
  ),
} satisfies Meta<typeof ChatChoicesView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Nothing changed: how a change is taken. */
export const Nothing: Story = { args: { pending: false } };
/** Changed, and not taken yet. */
export const Changed: Story = {};
/** Changed while the agent works. */
export const AtWork: Story = { args: { state: "waiting", works: true } };
/** Changed while the engine is out of reach. */
export const Offline: Story = { args: { state: "waiting", offline: true } };
/** On its way to the agent, after a press. */
export const Applying: Story = { args: { state: "applying" } };
/** Taken: said for a few seconds. */
export const Done: Story = { args: { state: "done", pending: false } };
/** Not taken: the toast says why. */
export const Failed: Story = { args: { state: "failed" } };
/** Something picked is missing: the chat says what. */
export const Refused: Story = { args: { state: "refused" } };
