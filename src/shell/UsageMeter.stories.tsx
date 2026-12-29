import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, withFixtures } from "@sb/fixtures";
import { seedUsage, type UsageSeed } from "@sb/fixtures/shell";
import { UsageMeter } from "./UsageMeter";

const used = (seed: UsageSeed) => withFixtures({ agents: EXAMPLE_AGENTS, groups: EXAMPLE_GROUPS, apply: () => seedUsage(seed) });

const meta = {
  title: "Shell/UsageMeter",
  component: UsageMeter,
  decorators: [
    (Story, { parameters }) => (
      // As the title bar holds it: a row that may be too short for it.
      <div data-title-columns className="flex h-10 items-center" style={{ width: parameters.bar as number | undefined }}>
        <Story />
      </div>
    ),
  ],
  parameters: used({}),
} satisfies Meta<typeof UsageMeter>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Claude's session, week and Fable week, well under their limits. */
export const Calm: Story = { parameters: used({ claude: { session: 42, week: 31, fable: 18 } }) };
/** From 70 % a bar turns orange, from 90 % red. */
export const NearTheLimits: Story = { parameters: used({ claude: { session: 93, week: 78, fable: 100 } }) };
/** Claude and Codex, each its windows. */
export const ClaudeAndCodex: Story = { parameters: used({ claude: { session: 42, week: 31 }, codex: true }) };
/** No room for all of it: the figure nearest its limit alone, and whose it is. */
export const NarrowBar: Story = { parameters: { ...used({ claude: { session: 42, week: 31 }, codex: true }), bar: 190 } };
/** Nothing known yet: its name, the way to the page. */
export const NothingYet: Story = { parameters: used({ none: true }) };
