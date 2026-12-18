import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { AskUi, machine } from "@sb/fixtures/agentsArea";
import { AGENT_IDS } from "@/ipc/pty";
import { GroupAgentMenu } from "./GroupAgentMenu";

const meta = {
  title: "Agents/GroupAgentMenu",
  component: GroupAgentMenu,
  render: () => (
    <div className="h-[560px]">
      <GroupAgentMenu />
      <AskUi request={{ kind: "groupAgentMenu", id: "g-signin", at: { x: 40, y: 40 } }} />
    </div>
  ),
  parameters: { docs: { story: { height: "560px" } }, ...withFixtures(machine()) },
} satisfies Meta<typeof GroupAgentMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A group's "Add an agent": every agent found, the Shell with them. */
export const Default: Story = {};

/** Two CLIs installed. */
export const FewFound: Story = {
  parameters: withFixtures(machine(["gemini", "qwen", "cursor", "grok", "opencode", "aider"])),
};

/** No agent's program found: a Shell is all there is to add, and it says where to go. */
export const NoneFound: Story = {
  parameters: withFixtures(machine(AGENT_IDS.filter((id) => id !== "shell" && id !== "custom"))),
};
