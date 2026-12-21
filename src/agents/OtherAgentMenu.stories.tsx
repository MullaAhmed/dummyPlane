import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { AskUi, machine } from "@sb/fixtures/agentsArea";
import { AGENT_IDS } from "@/ipc/pty";
import { OtherAgentMenu } from "./OtherAgentMenu";

const meta = {
  title: "Agents/OtherAgentMenu",
  component: OtherAgentMenu,
  render: () => (
    <div className="h-[520px]">
      <OtherAgentMenu />
      <AskUi request={{ kind: "otherAgentMenu", at: { x: 40, y: 40 } }} />
    </div>
  ),
  parameters: { docs: { story: { height: "520px" } }, ...withFixtures(machine()) },
} satisfies Meta<typeof OtherAgentMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Every agent found, the default one ticked. */
export const Default: Story = {};

/** Two CLIs installed. */
export const FewFound: Story = {
  parameters: withFixtures(machine(["gemini", "qwen", "cursor", "grok", "opencode", "aider", "ollama"])),
};

/** No agent's program found: the notice, over the Custom command. */
export const NoneFound: Story = {
  parameters: withFixtures(machine(AGENT_IDS.filter((id) => id !== "shell" && id !== "custom"))),
};
