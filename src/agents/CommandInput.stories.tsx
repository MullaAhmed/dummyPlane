import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent } from "storybook/test";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, LONG_TEXT, withFixtures } from "@sb/fixtures";
import { found } from "@sb/fixtures/agentsArea";
import { useCanvas } from "@/canvas/canvasStore";
import { CommandInput } from "./CommandInput";
import { targetAgents, type Target } from "./targets";

const IDS = EXAMPLE_AGENTS.map((a) => a.id);

/** The field as the command bar holds it: the canvas's agents and groups, on a bar's width. */
function Field(props: { fallback?: string[]; sendsTo?: string; autoTargets?: Target[] }) {
  const frames = useCanvas((s) => s.frames);
  const agents = targetAgents(IDS, (id) => EXAMPLE_AGENTS.find((a) => a.id === id)?.name, frames);
  return (
    <div className="dp-glass-strong flex w-[560px] flex-col rounded-lg p-1">
      <CommandInput
        agents={agents}
        groups={frames}
        fallback={props.fallback ?? []}
        sendsTo={props.sendsTo}
        autoTargets={props.autoTargets}
        placeholder="Message agents"
        emptyHint="Name who it goes to with @"
      />
    </div>
  );
}

/** Types into the field, the list above it open. */
const write = (text: string) => async () => {
  const field = await found("textarea");
  await userEvent.click(field);
  await userEvent.type(field, text);
};

const meta = {
  title: "Agents/CommandInput",
  component: CommandInput,
  args: { agents: [], groups: [], fallback: [], placeholder: "Message agents", emptyHint: "Name who it goes to with @" },
  render: () => (
    <div className="flex h-[480px] items-end">
      <Field />
    </div>
  ),
  parameters: { docs: { story: { height: "480px", autoplay: true } }, ...withFixtures({ agents: EXAMPLE_AGENTS, groups: EXAMPLE_GROUPS }) },
} satisfies Meta<typeof CommandInput>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Nothing typed, nobody targeted: Send is grey. */
export const Empty: Story = {};

/** Focused and empty: how to target shows before the first word. */
export const Focused: Story = { play: async () => userEvent.click(await found("textarea")) };

/** The active terminal is who a message with no `@` reaches: said above the field. */
export const SendsToActive: Story = {
  render: () => (
    <div className="flex h-[480px] items-end">
      <Field fallback={["t-hulk"]} sendsTo="Hulk" />
    </div>
  ),
  play: write("Run the tests again"),
};

/** The selection shows as chips: a group and an agent. */
export const Chips: Story = {
  render: () => (
    <div className="flex h-[480px] items-end">
      <Field autoTargets={[{ kind: "group", id: "g-index" }, { kind: "agent", id: "t-thor" }]} />
    </div>
  ),
};

/** `@`: everyone, the groups, the agents with their status. */
export const MentionList: Story = { play: write("@") };

/** `@th`: the list narrows. */
export const MentionSearch: Story = { play: write("@th") };

/** `/`: the commands the targeted CLIs take, those only some take marked. */
export const CommandList: Story = {
  render: () => (
    <div className="flex h-[480px] items-end">
      <Field autoTargets={[{ kind: "group", id: "g-signin" }]} />
    </div>
  ),
  play: write("/"),
};

/** A name nobody has. */
export const UnknownTarget: Story = { play: write("@nobody hello") };

/** A long message wraps and grows the field. */
export const LongMessage: Story = {
  render: () => (
    <div className="flex h-[480px] items-end">
      <Field autoTargets={[{ kind: "all" }]} />
    </div>
  ),
  play: async () => {
    await userEvent.click(await found("textarea"));
    // Pasted: typed letter by letter it takes seconds.
    await userEvent.paste(`${LONG_TEXT}. Then tell me what you changed.`);
  },
};
