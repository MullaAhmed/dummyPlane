import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT, withFixtures } from "@sb/fixtures";
import { ago, member, mission, overnight, report } from "@sb/fixtures/canvas";
import { InNode } from "@sb/fixtures/canvasViews";
import type { Mission } from "./mission";
import { MorningReportView } from "./MorningReportView";

function Report({ value }: { value: Mission }) {
  return (
    <InNode>
      <MorningReportView mission={value} />
    </InNode>
  );
}

const meta = {
  title: "Fleet/MorningReportView",
  component: MorningReportView,
  args: { mission: overnight() },
  render: (args) => <Report value={args.mission} />,
  parameters: withFixtures({}),
} satisfies Meta<typeof MorningReportView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A night that ended: done, checks by hand, the next step. */
export const Ended: Story = {};
/** A failed and an unfinished task beside the done ones. */
export const Mixed: Story = {
  args: {
    mission: overnight({
      members: [
        member("Hulk", "Session cookie", { report: report("Cookie set."), merged: true }),
        member("Thor", "Sign-in page", { report: report(LONG_TEXT, "echec") }),
        member("Storm", "End-to-end test", { report: report("The runner could not start.", "bloque") }),
      ],
    }),
  },
};
/** Nothing done: it says so. */
export const Nothing: Story = { args: { mission: mission({ state: "terminee", overnight: true, budgetMin: 480, startedAt: ago(480), endedAt: ago(1) }) } };
/** Land waits: the next step points at it. */
export const LandNext: Story = {
  args: { mission: overnight({ landing: { target: "main", branch: "dummyplane/sign-in", tip: "a1b2c3d", commits: ["a1b2c3d feat: sign-in"], count: 1, fastForward: true, at: 1 } }) },
};
