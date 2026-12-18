import type { Meta, StoryObj } from "@storybook/react-vite";
import { Compare } from "@sb/blocks/Compare";
import { withFixtures } from "@sb/fixtures";
import { describeRedesign, Fit, MOCKUP_ARG_TYPES, MOCKUP_ARGS, sceneFixtures, Stacked, type MockupSet } from "@sb/fixtures/redesign";
import { HomeScreen } from "@/home/HomeScreen";

const meta: Meta<{ mockups: MockupSet }> = {
  title: "Redesign/Home",
  args: MOCKUP_ARGS,
  argTypes: MOCKUP_ARG_TYPES,
};

export default meta;
type Story = StoryObj<typeof meta>;

/** Three projects, agents live in two of them. */
export const ThreeProjects: Story = {
  render: ({ mockups }) => (
    <Stacked>
      <div className="p-6">
        <Compare mockup={`${mockups}/01-home.png`}>
          <Fit width={1440} height={900}>
            <div className="size-full overflow-hidden [&>div]:size-full!">
              <HomeScreen />
            </div>
          </Fit>
        </Compare>
      </div>
    </Stacked>
  ),
  parameters: {
    ground: "none",
    ...withFixtures(sceneFixtures({ open: null })),
    docs: {
      ...describeRedesign(
        "FounderOS Home: status line, Needs you, figure tiles, Set up N of M.",
        [
          "Status line: 2 need you · 3 working · 5 live agents · 2 done today",
          "Project cards keep their data, one mark per state; a missing folder says so",
          "Needs you lists who waits and opens the agent, no answers in place",
          "Figure tiles in mono; usage shows a dash and Set up, never 0",
          "Set up 4 of 7: signed in to Claude Code, Codex, Gemini, Grok Build; index the repo (Required); instructions; a sub-agent preset",
        ],
        ["The mock-up has a fourth project whose folder is gone; the story keeps to the three example projects.", "Home's scene follows the canvas scene of the other mock-ups."],
      ),
      story: { height: "1300px" },
    },
  },
};
