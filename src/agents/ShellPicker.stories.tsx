import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { EXAMPLE_SHELLS } from "@sb/fixtures/agentsArea";
import { SHELL_LABELS } from "@/nodes/terminal/launch";
import { ShellIcon, ShellPicker } from "./ShellPicker";

const meta = {
  title: "Agents/ShellPicker",
  component: ShellPicker,
  args: { shells: EXAMPLE_SHELLS, chosen: "powershell", hint: "Then click the canvas to place it", onBack: fn(), onPick: fn() },
  // The ＋ menu's popover: its width, its column, its surface.
  render: (args) => (
    <div className="dp-glass-strong flex w-72 flex-col rounded-md p-1">
      <ShellPicker {...args} />
    </div>
  ),
  parameters: { docs: { story: { height: "380px" } } },
} satisfies Meta<typeof ShellPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Every shell of a Windows machine, the last one picked checked and under the keyboard. */
export const Default: Story = {};

/** Git Bash was the last one. */
export const GitBashChosen: Story = { args: { chosen: "gitbash" } };

/** Two shells. */
export const TwoShells: Story = { args: { shells: ["cmd", "powershell"] } };

/** `ShellIcon`: the chip of each shell. */
export const Icons: Story = {
  render: () => (
    <div className="flex flex-wrap gap-4 text-xs text-dp-text-2">
      {(["default", ...EXAMPLE_SHELLS] as const).map((shell) => (
        <span key={shell} className="flex items-center gap-2">
          <ShellIcon shell={shell} />
          {SHELL_LABELS[shell]}
        </span>
      ))}
    </div>
  ),
};
