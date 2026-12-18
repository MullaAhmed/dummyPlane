import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { withFixtures } from "@sb/fixtures";
import { InstallPrompt } from "./InstallPrompt";

const meta = {
  title: "Agents/InstallPrompt",
  component: InstallPrompt,
  args: { agent: "codex", onBack: fn(), onRun: fn() },
  decorators: [
    (Story) => (
      <div className="dp-glass-strong flex w-72 flex-col rounded-md p-1">
        <Story />
      </div>
    ),
  ],
  parameters: { docs: { story: { height: "360px" } }, ...withFixtures({ ipc: { npm_available: true, refresh_path: null } }) },
} satisfies Meta<typeof InstallPrompt>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A PowerShell one-liner: read whole before the click that runs it. */
export const Default: Story = {};

/** An npm package: it needs Node.js, said under the command. */
export const NeedsNode: Story = { args: { agent: "gemini" } };

/** npm not found: the run button is greyed, with where to get Node.js and a way to look again. */
export const NpmMissing: Story = {
  args: { agent: "gemini" },
  parameters: withFixtures({ ipc: { npm_available: false, refresh_path: null } }),
};

/** The longest command. */
export const LongCommand: Story = { args: { agent: "qwen" } };
