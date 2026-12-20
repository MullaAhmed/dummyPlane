import type { Meta, StoryObj } from "@storybook/react-vite";
import { card } from "@sb/fixtures/nodes";
import type { CarrierMark } from "@/kanban/carrierState";
import { AgentChip, CHIP, Tag } from "./AgentChip";

const onCard = card("c1", "Keep the page after sign-in", { agent: "Hulk" });
const view = (mark: CarrierMark, resets?: string) => ({ id: "t", name: "Hulk", mark, ...(resets ? { resets } : {}) });

const meta = {
  title: "Nodes/Kanban/AgentChip",
  component: AgentChip,
  args: { card: onCard, carrier: view("working") },
  render: (args) => (
    <div className="w-60 rounded-lg border border-dp-line bg-dp-card p-2">
      <AgentChip {...args} />
    </div>
  ),
  parameters: { docs: { story: { height: "100px" } } },
} satisfies Meta<typeof AgentChip>;

export default meta;
type Story = StoryObj<typeof meta>;

/** At work: the tint and the filled dot say it. */
export const Working: Story = {};
/** Waiting for the user. */
export const Waiting: Story = { args: { carrier: view("waiting") } };
/** Its turn over, something it started still runs. */
export const Tasks: Story = { args: { carrier: view("tasks") } };
/** At rest. */
export const Idle: Story = { args: { carrier: view("idle") } };
/** At its usage limit, with when it resets. */
export const Limit: Story = { args: { carrier: view("limit", "8:50pm") } };
/** Put to sleep by dummyPlane. */
export const Asleep: Story = { args: { carrier: view("asleep") } };
/** Its process is starting. */
export const Starting: Story = { args: { carrier: view("starting") } };
/** Its process ended. */
export const Stopped: Story = { args: { carrier: view("stopped") } };
/** Its CLI quit, its shell runs. */
export const Left: Story = { args: { carrier: view("left") } };
/** Its terminal is gone from the canvas. */
export const Closed: Story = { args: { carrier: view("closed") } };
/** Its report: blocked, in the wait tone. */
export const Blocked: Story = { args: { carrier: undefined, card: { ...onCard, agentStatus: "blocked" } } };
/** Its report: failed, in red. */
export const Failed: Story = { args: { carrier: undefined, card: { ...onCard, agentStatus: "failed" } } };
/** Nobody's report moves it: who holds it. */
export const Held: Story = { args: { carrier: undefined, card: card("c2", "x", {}), holder: { holder: "Thor", at: Date.now() - 2 * 60_000 } } };
/** Held with no news for long. */
export const HeldQuiet: Story = { args: { carrier: undefined, card: card("c3", "x", {}), holder: { holder: "Thor", at: Date.now() - 95 * 60_000 } } };
/** A name nobody is known by. */
export const NameOnly: Story = { args: { carrier: undefined, card: card("c4", "x", { agent: "Wanda" }) } };
/** A long agent name truncates inside the card. */
export const LongName: Story = { args: { carrier: { id: "t", name: "Nehemia the very thorough end-to-end tester", mark: "waiting" } } };
/** The card's other meta: the small tag (Tag, CHIP). */
export const PlainTag: Story = {
  render: () => (
    <div className="flex gap-2">
      <Tag hint="A role of the fleet type" className={`${CHIP} border border-dp-line text-dp-text-2`}>
        Fixer
      </Tag>
      <Tag className={`${CHIP} bg-dp-surface text-dp-text-2`}>#42</Tag>
    </div>
  ),
};
