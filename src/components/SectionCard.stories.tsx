import type { Meta, StoryObj } from "@storybook/react-vite";
import { StatusDot } from "@/nodes/terminal/StatusDot";
import { Figure } from "./Figure";
import { SectionCard, SectionRow, SectionRows } from "./SectionCard";
import { ShareBar, ShareKey, shareStep } from "./ShareBar";
import { Tag } from "./Tag";

/** The redesign's shared parts: a card with one job, its rows, a figure, a share bar and a tag. */
const meta = {
  title: "Primitives/SectionCard",
  component: SectionCard,
  args: { title: "Needs you", count: 2 },
} satisfies Meta<typeof SectionCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Two rows under their head. */
export const Rows: Story = {
  render: (args) => (
    <SectionCard {...args} className="w-96">
      <SectionRows>
        <SectionRow>
          <StatusDot state="waiting" />
          <span className="font-medium">Thor</span>
          <span className="text-xs text-dp-text-2">example-project</span>
          <span className="ml-auto text-xs text-dp-wait">Waiting</span>
        </SectionRow>
        <SectionRow>
          <StatusDot state="error" />
          <span className="font-medium">Nehemia</span>
          <span className="text-xs text-dp-text-2">example-project</span>
          <span className="ml-auto text-xs text-dp-danger">Failed</span>
        </SectionRow>
      </SectionRows>
    </SectionCard>
  ),
};

/** With a hint under its title and a tag at its end. */
export const HintAndEnd: Story = {
  args: { title: "Set up", count: "2 of 5", hint: "Each step unlocks more of dummyPlane", end: <Tag>Required</Tag> },
  render: (args) => <SectionCard {...args} className="w-96" />,
};

/** Figures: known, with a unit and its share bar, and not known yet (a dash, never 0). */
export const Figures: Story = {
  render: () => (
    <div className="grid w-[36rem] grid-cols-3 gap-4">
      <div className="dp-glass-strong rounded-xl p-4">
        <Figure text="5" label="live agents">
          <ShareBar className="mt-2" parts={[{ key: "waiting", value: 1, tone: "wait" }, { key: "working", value: 3, tone: 0 }, { key: "ready", value: 1, tone: 2 }]} />
        </Figure>
      </div>
      <div className="dp-glass-strong rounded-xl p-4">
        <Figure text="8.2 GB" label="memory in use">
          <ShareBar className="mt-2" parts={[4.6, 1.9, 0.8, 0.5, 0.4].map((value, i) => ({ key: String(i), value, tone: shareStep(i) }))} />
        </Figure>
      </div>
      <div className="dp-glass-strong rounded-xl p-4">
        <Figure text={null} label="week used">
          <ShareBar className="mt-2" parts={[]} />
        </Figure>
      </div>
    </div>
  ),
};

/** The five steps of the ink and the state colours, with their square keys. */
export const ShareTones: Story = {
  render: () => (
    <div className="flex w-96 flex-col gap-3">
      <ShareBar parts={([0, 1, 2, 3, 4, "wait", "ok", "danger"] as const).map((tone) => ({ key: String(tone), value: 1, tone }))} />
      <div className="flex gap-3">
        {([0, 1, 2, 3, 4, "wait", "ok", "danger"] as const).map((tone) => (
          <ShareKey key={tone} tone={tone} />
        ))}
      </div>
    </div>
  ),
};
