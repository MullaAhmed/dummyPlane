import type { Meta, StoryObj } from "@storybook/react-vite";
import { browserScene, type BrowserScene } from "@sb/fixtures/browser";
import { nodeRecord, NodeBox, seedRecords } from "@sb/fixtures/nodes";
import { farStore } from "@/nodes/far/farZoom";
import BrowserNode from "./BrowserNode";

const meta = {
  title: "Nodes/Browser",
  component: BrowserNode,
  args: { nodeId: "web" },
  decorators: [
    (Story) => (
      <NodeBox width={760} height={600}>
        <Story />
      </NodeBox>
    ),
  ],
} satisfies Meta<typeof BrowserNode>;

export default meta;
type Story = StoryObj<typeof meta>;

const on = (scene: BrowserScene = {}, far = false): Pick<Story, "beforeEach"> => ({
  beforeEach: () => {
    const undo = browserScene(scene);
    seedRecords({ web: nodeRecord("browser", { chatId: "quill", title: "Quill notes" }) });
    const was = farStore.getState();
    farStore.setState({ ...was, far });
    return () => {
      farStore.setState(was);
      undo();
    };
  },
});

/** Near enough to read: the same browser as beside the chat. */
export const Near: Story = { ...on() };
/** Too far to read: its title and address over the last picture. */
export const Far: Story = { ...on({}, true) };
export const AgentUsingIt: Story = { ...on({ agents: true, controller: "agent" }) };
