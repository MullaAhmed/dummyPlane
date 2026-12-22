import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ComponentProps } from "react";
import { fn } from "storybook/test";
import { EXAMPLE_FOLDER, LONG_TEXT } from "@sb/fixtures";
import { EXAMPLE_SHELLS } from "@sb/fixtures/agentsArea";
import { Button } from "@/components/ui/button";
import { LaunchOptionsForm } from "./LaunchOptionsForm";

/** The form types into its own value, as its menu holds it. */
function Typed(props: ComponentProps<typeof LaunchOptionsForm>) {
  const [value, setValue] = useState(props.value);
  return (
    <div className="dp-glass-strong flex w-72 flex-col rounded-md p-1 pb-3">
      <LaunchOptionsForm {...props} value={value} onChange={setValue} />
    </div>
  );
}

const meta = {
  title: "Agents/LaunchOptionsForm",
  component: LaunchOptionsForm,
  args: {
    value: { cwd: EXAMPLE_FOLDER, shell: "powershell", title: "", command: "" },
    shells: EXAMPLE_SHELLS,
    onChange: fn(),
    showCommand: false,
    onBack: fn(),
  },
  render: (args) => <Typed {...args} />,
  parameters: { docs: { story: { height: "420px" } } },
} satisfies Meta<typeof LaunchOptionsForm>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The footer's "Options": folder, shell and title of the next launches, and Remote Control for the next Claude. */
export const LaunchOptions: Story = { args: { showRemote: true }, parameters: { docs: { story: { height: "480px" } } } };

/** Remote Control asked for: the next Claude opens as a terminal, then the switch is off again. */
export const RemoteControlOn: Story = {
  args: { showRemote: true, value: { cwd: EXAMPLE_FOLDER, shell: "powershell", title: "", command: "", remoteControl: true } },
  parameters: { docs: { story: { height: "480px" } } },
};

/** A Custom terminal: its command comes first. */
export const CustomCommand: Story = {
  args: {
    showCommand: true,
    title: "Custom",
    footer: (
      <Button type="button" disabled className="w-full">
        Launch
      </Button>
    ),
  },
  parameters: { docs: { story: { height: "520px" } } },
};

/** Filled in, with a long command and folder. */
export const Filled: Story = {
  args: {
    showCommand: true,
    title: "Custom",
    value: { cwd: `${EXAMPLE_FOLDER}/packages/sign-in-flow-end-to-end-tests`, shell: "gitbash", title: LONG_TEXT, command: "npm run dev -- --host 127.0.0.1 --port 5173 --strictPort --open" },
  },
  parameters: { docs: { story: { height: "520px" } } },
};

/** A mission's agent stays in its worktree: the folder is shown, not changed, and says why. */
export const FolderLocked: Story = {
  args: { folderLocked: "A mission's agent stays in its worktree.", onBack: undefined },
};
