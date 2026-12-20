import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AgentPickRows } from "./AgentPickRows";

const meta = {
  title: "Agents/AgentPickRows",
  component: AgentPickRows,
  args: { ids: ["claude", "codex", "shell"], selected: "claude", onPick: fn() },
  // The rows are radio items: they only stand inside an open menu.
  render: (args) => (
    <div className="h-[520px]">
      <DropdownMenu open modal={false}>
        <DropdownMenuTrigger asChild>
          <span className="block size-px" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-60 p-1">
          <AgentPickRows {...args} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  ),
  parameters: { docs: { story: { height: "520px" } } },
} satisfies Meta<typeof AgentPickRows>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The default agent ticked. */
export const Default: Story = {};

/** Every agent: the ones whose deletes nothing stops say so under their name. */
export const AllAgents: Story = {
  args: { ids: ["claude", "codex", "gemini", "qwen", "cursor", "grok", "opencode", "aider", "ollama", "shell"], selected: "codex" },
};

/** A single agent. */
export const OnlyShell: Story = { args: { ids: ["shell"], selected: "shell" } };
