import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen, userEvent, within } from "storybook/test";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, withFixtures } from "@sb/fixtures";
import { exampleTokenReport, seedUsage, type UsageSeed } from "@sb/fixtures/shell";
import { UsageMeter } from "./UsageMeter";

const used = (seed: UsageSeed) =>
  withFixtures({ agents: EXAMPLE_AGENTS, groups: EXAMPLE_GROUPS, ipc: { token_usage: exampleTokenReport() }, apply: () => seedUsage(seed) });

const meta = {
  title: "Shell/UsageMeter",
  component: UsageMeter,
  // The meter's popover opens under it, its right edge on the meter's: it stands at the right.
  render: () => (
    <div className="flex justify-end">
      <UsageMeter />
    </div>
  ),
  parameters: { docs: { story: { height: "760px" } }, ...used({}) },
} satisfies Meta<typeof UsageMeter>;

export default meta;
type Story = StoryObj<typeof meta>;

const openDetail: Story["play"] = async ({ canvasElement }) => {
  await userEvent.click(await within(canvasElement).findByRole("button"));
  await screen.findByRole("dialog");
};

/** Claude's session, week and Fable week, well under their limits. */
export const Calm: Story = { parameters: used({ claude: { session: 42, week: 31, fable: 18 } }) };
/** From 70 % a bar turns orange, from 90 % red. */
export const NearTheLimits: Story = { parameters: used({ claude: { session: 93, week: 78, fable: 100 } }) };
/** Claude and Codex, each its windows. */
export const ClaudeAndCodex: Story = { parameters: used({ claude: { session: 42, week: 31 }, codex: true }) };
/** Sessions but no plan limits: the meter is its name. */
export const NoLimits: Story = { parameters: used({ claude: null }) };
/** Nothing reported yet: not drawn. */
export const NothingReported: Story = { parameters: used({ none: true }) };
/** The detail on a click: limits, the run's sessions, models, prompt cache. */
export const Detail: Story = { parameters: used({ claude: { session: 93, week: 78 }, codex: true, gemini: true }), play: openDetail };
/** The detail without plan limits. */
export const DetailNoLimits: Story = { parameters: used({ claude: null }), play: openDetail };
/** The 30 days of tokens, a link of the detail. */
export const Tokens: Story = {
  parameters: used({ claude: { session: 42, week: 31 } }),
  play: async (context) => {
    await openDetail(context);
    await userEvent.click(await screen.findByRole("button", { name: /30 days/ }));
    await screen.findByText("By agent");
  },
};
