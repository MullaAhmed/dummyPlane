import type { Meta, StoryObj } from "@storybook/react-vite";
import { FINISHED, CardStory } from "@sb/fixtures/chat";
import { WithoutLine, type Without } from "./WithoutLine";

const SKILL: Without = { folder: "C:/example-project", unsearched: false, line: 'skill "review", MCP server "example-docs"', refuses: false, fault: false };
const CHECK: Without = { folder: "C:/example-project", unsearched: false, line: 'hook "PreToolUse (Bash)" (may refuse a call), skill "review", and, though approved, 2 that cannot be loaded without them', refuses: true, fault: false };
const FAULT: Without = { folder: "C:/example-project", unsearched: false, line: 'skill "review", MCP server "example-docs", command "release"', refuses: false, fault: true };

/** What an agent works without, as the person has not approved it: under a terminal's body, and in a chat. */
const meta = {
  title: "Nodes/Without",
  component: WithoutLine,
  args: { without: SKILL },
  parameters: { layout: "fullscreen" },
  render: ({ without }) => (
    <div className="m-4 flex flex-wrap items-start gap-6">
      <CardStory chat={{ rows: FINISHED.slice(0, 3), without }} />
      <div className="w-140 overflow-hidden rounded-lg border border-dp-line bg-dp-terminal">
        <div className="h-40" />
        <div className="border-t border-dp-line bg-dp-terminal-head px-2.5 py-1">
          <WithoutLine without={without} />
        </div>
      </div>
    </div>
  ),
} satisfies Meta<typeof WithoutLine>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Quiet: Story = {};
export const ACheckIsOff: Story = { args: { without: CHECK } };
export const TheAppsFault: Story = { args: { without: FAULT } };
export const BothAtOnce: Story = { args: { without: { ...CHECK, fault: true } } };
export const SkillsNotLookedFor: Story = { args: { without: { ...SKILL, line: "", unsearched: true } } };
export const CheckOffAndNotLookedFor: Story = { args: { without: { ...CHECK, line: 'hook "PreToolUse (Bash)" (may refuse a call)', unsearched: true } } };
