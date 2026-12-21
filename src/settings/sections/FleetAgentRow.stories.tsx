import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { AGENT_IDS } from "@/ipc/pty";
import { withFixtures } from "@sb/fixtures";
import { inCard } from "@sb/fixtures/settings";
import { FleetAgentRow } from "./FleetAgentRow";

const meta = { title: "Settings/FleetAgentRow", component: FleetAgentRow, decorators: [inCard(560)] } satisfies Meta<typeof FleetAgentRow>;

export default meta;
type Story = StoryObj<typeof meta>;

/** As a row of a form. */
export const Row: Story = {};

/** In one line, at the right of a section's tabs. */
export const Inline: Story = { args: { inline: true } };

/** The list open, with only Claude Code installed: the others are greyed and say why. */
export const OnlyClaudeInstalled: Story = {
  parameters: withFixtures({ ipc: { list_agents: AGENT_IDS.map((id) => ({ id, available: id === "claude" })) } }),
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("combobox"));
  },
};
