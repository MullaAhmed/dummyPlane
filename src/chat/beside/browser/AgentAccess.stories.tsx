import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, waitFor, within } from "storybook/test";
import { browserScene } from "@sb/fixtures/browser";
import { AgentAccessSetting } from "./AgentAccess";

/** The browser's switch in Settings › Agents, for the project open. */
const meta = {
  title: "Settings/Browser switch",
  component: AgentAccessSetting,
  decorators: [
    (Story) => (
      <div className="dp-glass-strong w-[640px] rounded-xl p-6">
        <Story />
      </div>
    ),
  ],
  beforeEach: () => browserScene(),
} satisfies Meta<typeof AgentAccessSetting>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Off: Story = {};
export const On: Story = { beforeEach: () => browserScene({ agents: true }) };
export const Asking: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(await waitFor(() => within(canvasElement).getByRole("button", { name: "Allow agents" })));
  },
};
