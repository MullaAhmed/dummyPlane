import type { Meta, StoryObj } from "@storybook/react-vite";
import { Compare } from "@sb/blocks/Compare";
import { withFixtures } from "@sb/fixtures";
import { press } from "@sb/fixtures/agentsArea";
import { describeRedesign, MOCKUP_ARG_TYPES, MOCKUP_ARGS, sceneFixtures, type MockupSet } from "@sb/fixtures/redesign";
import type { AgentProcess } from "@/ipc/agentRam";
import { TerminalHeader } from "@/nodes/terminal/TerminalHeader";
import { useActivity } from "@/store/agentActivity";
import { terminalOf, useNodes } from "@/store/nodes";
import { useTerminalStatus } from "@/store/terminalStatus";

const meta: Meta<{ mockups: MockupSet }> = {
  title: "Redesign/RamPopover",
  args: MOCKUP_ARGS,
  argTypes: MOCKUP_ARG_TYPES,
};

export default meta;
type Story = StoryObj<typeof meta>;

const process = (pid: number, name: string, mb: number, stoppable = true): AgentProcess => ({ pid, created: `13380000000000${pid}`, name, bytes: mb * 1024 ** 2, stoppable });
const HULK = [process(10412, "claude", 610, false), process(18244, "node", 540), process(14820, "cargo", 410), process(20316, "vite", 240), process(9804, "pwsh", 110, false)];
const LOKI = [process(21408, "node", 2260), process(16632, "python", 1232), process(30112, "grok", 680, false), process(9120, "git", 400), process(8456, "pwsh", 90, false)];

/** A terminal's header as the canvas draws it, over an empty body: the chip is in it, its menu opens below. */
function Terminal({ id }: { id: string }) {
  const payload = useNodes((s) => terminalOf(s.nodes[id]));
  const status = useTerminalStatus(id);
  const activity = useActivity(id);
  if (!payload) return null;
  return (
    <div className="h-full w-[746px] overflow-hidden rounded-xl border border-dp-line bg-dp-canvas">
      <div className="flex justify-stretch [&>*]:w-full">
        <TerminalHeader nodeId={id} payload={payload} status={status} activity={activity} onClose={() => {}} showStatus={false} />
      </div>
    </div>
  );
}

const story = (id: string, mockup: string, processes: AgentProcess[], docs: ReturnType<typeof describeRedesign>): Story => ({
  render: ({ mockups }) => (
    <div className="p-6">
      <Compare mockup={`${mockups}/${mockup}`} height={450}>
        <Terminal id={id} />
      </Compare>
    </div>
  ),
  play: async () => press("button[data-ram]"),
  parameters: {
    pad: 0,
    ...withFixtures(sceneFixtures({ ipc: { agent_processes: processes } })),
    docs: { ...docs, story: { height: "1000px", autoplay: true } },
  },
});

/** Hulk, 1.9 GB: the menu opens on the chip. */
export const WithinLimits: Story = story(
  "t-hulk",
  "04-ram-popover.png",
  HULK,
  describeRedesign("FounderOS Spend this month: one figure, a bar, rows.", [
    "One big figure in mono, a line on what it is made of",
    "A bar split by process, swatches match the rows",
    "Right-aligned figures, pid, Stop as a ghost word",
    "The agent and its shell named, no Stop",
  ]),
);

/** Loki, 4.6 GB: the chip takes the wait colour. */
export const Over4GB: Story = story(
  "t-loki",
  "04-ram-popover-large.png",
  LOKI,
  describeRedesign("Colour means news, with a triangle and a word.", ["Chip and figure take the wait colour with a triangle and A lot for one agent"]),
);
