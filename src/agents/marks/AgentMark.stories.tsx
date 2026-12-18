import type { Meta, StoryObj } from "@storybook/react-vite";
import { AGENT_IDS } from "@/ipc/pty";
import { AGENTS } from "../catalog";
import { AgentMark, type MarkTone } from "./AgentMark";

const TONES: MarkTone[] = ["auto", "brand", "ink"];

const meta = {
  title: "Agents/AgentMark",
  component: AgentMark,
  args: { agent: "claude", tone: "auto", className: "size-8 text-dp-text" },
  argTypes: { agent: { control: "select", options: AGENT_IDS }, tone: { control: "inline-radio", options: TONES } },
} satisfies Meta<typeof AgentMark>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One mark, every prop on the controls. */
export const Playground: Story = {};

/** A CLI with no mark of its own: a plain glyph. */
export const Glyph: Story = { args: { agent: "custom" } };

/** Every agent in each tone: `auto` takes the brand's colour where it reads on this palette. */
export const AllAgents: Story = {
  parameters: { docs: { story: { height: "480px" } } },
  render: () => (
    <div className="grid w-max grid-cols-[auto_repeat(3,56px)] items-center gap-x-4 gap-y-3 text-xs text-dp-text-2">
      <span />
      {TONES.map((tone) => (
        <span key={tone} className="font-mono">
          {tone}
        </span>
      ))}
      {AGENT_IDS.map((id) => (
        <div key={id} className="contents">
          <span>{AGENTS[id].label}</span>
          {TONES.map((tone) => (
            <AgentMark key={tone} agent={id} tone={tone} className="size-5 text-dp-text" />
          ))}
        </div>
      ))}
    </div>
  ),
};

/** The sizes it is drawn at: rows, cards, larger. */
export const Sizes: Story = {
  render: () => (
    <div className="flex items-center gap-4 text-dp-text">
      {["size-3.5", "size-4", "size-5", "size-8", "size-12"].map((size) => (
        <AgentMark key={size} agent="gemini" className={size} />
      ))}
    </div>
  ),
};
