import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { FLEET_ID, running, seedFleet } from "@sb/fixtures/canvas";
import { InNode, OfFleet } from "@sb/fixtures/canvasViews";
import type { Mission } from "./mission";
import { ScratchLine } from "./ScratchLine";

const scratch = (folder: string) => () => running({ folders: { scratch: folder } });
const fleet = (value: () => Mission, agent: "claude" | "codex" = "claude") => withFixtures({ apply: () => seedFleet(value(), { agent }) });

const meta = {
  title: "Fleet/ScratchLine",
  component: ScratchLine,
  args: { nodeId: FLEET_ID, mission: running() },
  render: () => (
    <InNode>
      <OfFleet>{(mission) => <ScratchLine nodeId={FLEET_ID} mission={mission} />}</OfFleet>
    </InNode>
  ),
  parameters: fleet(scratch("D:/temp/dummyplane/sign-in")),
} satisfies Meta<typeof ScratchLine>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The scratch folder of the mission, and Show. */
export const Folder: Story = {};
/** A long path, cut. */
export const LongPath: Story = { parameters: fleet(scratch("D:/temp/dummyplane/rework-the-sign-in-flow-end-to-end/scratch/reports-and-notes")) };
/** A Codex team: the hint says who may use it. */
export const Codex: Story = { parameters: fleet(scratch("D:/temp/dummyplane/sign-in"), "codex") };
/** No scratch folder: nothing. */
export const None: Story = { parameters: fleet(() => running()) };
