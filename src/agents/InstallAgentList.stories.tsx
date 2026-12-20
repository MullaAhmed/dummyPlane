import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { InstallAgentList } from "./InstallAgentList";

const meta = {
  title: "Agents/InstallAgentList",
  component: InstallAgentList,
  args: { ids: ["codex", "gemini", "opencode"], onBack: fn(), onInstall: fn() },
  decorators: [
    (Story) => (
      <div className="dp-glass-strong flex w-72 flex-col rounded-md p-1">
        <Story />
      </div>
    ),
  ],
  parameters: { docs: { story: { height: "480px" } } },
} satisfies Meta<typeof InstallAgentList>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Three agents not on this PC. */
export const Default: Story = {};

/** Every agent that can be installed: those whose deletes nothing stops say it. */
export const AllMissing: Story = {
  args: { ids: ["claude", "codex", "gemini", "qwen", "cursor", "grok", "opencode", "aider", "ollama"] },
  parameters: { docs: { story: { height: "760px" } } },
};

/** Nothing left to install. */
export const Empty: Story = { args: { ids: [] } };
