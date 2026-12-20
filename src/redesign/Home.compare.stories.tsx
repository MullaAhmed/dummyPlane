import type { Meta, StoryObj } from "@storybook/react-vite";
import { Compare } from "@sb/blocks/Compare";
import { describeRedesign, Screen, Stacked } from "@sb/fixtures/redesign";

const meta: Meta = { title: "Redesign/Home" };

export default meta;
type Story = StoryObj<typeof meta>;

/** Three projects, agents live in two of them. */
export const ThreeProjects: Story = {
  render: (_, { globals }) => (
    <Stacked>
      <div className="p-6">
        <Compare before="home-live" palette={globals.palette}>
          <Screen id="home-homescreen--live-agents" globals={globals} />
        </Compare>
      </div>
    </Stacked>
  ),
  parameters: {
    pad: 0,
    docs: {
      ...describeRedesign("Who needs you, at a glance, under the projects.", [
        "A status line under the title, in plain words",
        "Project cards say what each agent does on a line of its own: nothing is cut any more",
        "Needs you, Done today, the figures, the live agents of every project, and what is left to set up",
      ]),
      story: { height: "1300px" },
    },
  },
};
