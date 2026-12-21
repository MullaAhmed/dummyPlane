import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { fails, withFixtures, type AgentSeed } from "@sb/fixtures";
import { RamChip } from "./RamChip";

const agent = (ramGb?: number): AgentSeed => ({ id: "rc-hulk", name: "Hulk", state: "working", ...(ramGb ? { ramGb } : {}) });
const PROCESSES = [
  { pid: 8120, created: "1", name: "claude", bytes: 620 * 1024 ** 2, stoppable: false },
  { pid: 9204, created: "2", name: "node (vite)", bytes: 940 * 1024 ** 2, stoppable: true },
  { pid: 10112, created: "3", name: "chrome-headless-shell", bytes: 380 * 1024 ** 2, stoppable: true },
  { pid: 11004, created: "4", name: "powershell", bytes: 62 * 1024 ** 2, stoppable: false },
];
const open = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
  await userEvent.click(within(canvasElement).getByRole("button"));
};

const meta = {
  title: "Nodes/Terminal/RamChip",
  component: RamChip,
  args: { nodeId: "rc-hulk" },
  render: (args) => (
    <div className="flex justify-end pr-2" style={{ width: 340 }}>
      <RamChip {...args} />
    </div>
  ),
  parameters: { ...withFixtures({ agents: [agent(1.9)], ipc: { agent_processes: PROCESSES } }), docs: { story: { height: "100px" } } },
} satisfies Meta<typeof RamChip>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A quiet figure, at the start of the header's end. */
export const Usual: Story = {};
/** 4 GB and more: the warning tone. */
export const Large: Story = { parameters: withFixtures({ agents: [agent(4.6)], ipc: { agent_processes: PROCESSES } }) };
/** A click lists the processes, with Stop on those that may be stopped. */
export const Processes: Story = { parameters: { docs: { story: { height: "420px" } } }, play: open };
/** While they are read. */
export const Reading: Story = {
  parameters: { ...withFixtures({ agents: [agent(1.9)], ipc: { agent_processes: () => new Promise(() => {}) } }), docs: { story: { height: "260px" } } },
  play: open,
};
/** They could not be read. */
export const Unread: Story = {
  parameters: { ...withFixtures({ agents: [agent(1.9)], ipc: { agent_processes: fails("io", "The processes could not be listed.") } }), docs: { story: { height: "260px" } } },
  play: open,
};
/** No sample yet: nothing at all. */
export const NoSample: Story = {
  parameters: withFixtures({ agents: [agent()] }),
  render: (args) => (
    <div className="flex items-center gap-2 text-xs text-dp-text-3">
      <RamChip {...args} />
      The chip renders nothing.
    </div>
  ),
};
