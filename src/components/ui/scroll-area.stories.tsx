import type { Meta, StoryObj } from "@storybook/react-vite";
import { AGENT_NAMES } from "@sb/fixtures";
import { ScrollArea, ScrollBar } from "./scroll-area";

const ROWS = Array.from({ length: 30 }, (_, i) => `${AGENT_NAMES[i % AGENT_NAMES.length]}, step ${i + 1}`);

const Rows = ({ rows }: { rows: string[] }) => (
  <ul className="grid gap-2 p-3 text-(length:--text-ui) text-dp-text">
    {rows.map((row) => (
      <li key={row}>{row}</li>
    ))}
  </ul>
);

const BOX = "h-56 w-64 rounded-lg border border-dp-line bg-dp-surface";

const meta = {
  title: "Primitives/ScrollArea",
  component: ScrollArea,
  // `always`: the thumb stays up for the story; the app's default shows it under the pointer.
  args: { type: "always", className: BOX },
  render: (args) => (
    <ScrollArea {...args}>
      <Rows rows={ROWS} />
    </ScrollArea>
  ),
} satisfies Meta<typeof ScrollArea>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A list longer than its box: the thumb on the right. */
export const Vertical: Story = {};

/** As the app has it: the thumb shows while the pointer is over the area, or it scrolls. */
export const OnHover: Story = { args: { type: "hover" } };

/** Short enough to fit: no thumb. */
export const Fits: Story = {
  render: (args) => (
    <ScrollArea {...args} type="auto">
      <Rows rows={ROWS.slice(0, 4)} />
    </ScrollArea>
  ),
};

/** A row wider than its box, with a horizontal bar of its own. */
export const Horizontal: Story = {
  render: (args) => (
    <ScrollArea {...args} className="w-96 rounded-lg border border-dp-line bg-dp-surface">
      <div className="flex w-max gap-3 p-3">
        {AGENT_NAMES.map((name) => (
          <div key={name} className="grid h-20 w-28 place-items-center rounded-md bg-dp-card text-(length:--text-ui) text-dp-text">
            {name}
          </div>
        ))}
      </div>
      <ScrollBar orientation="horizontal" />
    </ScrollArea>
  ),
};

/** Both ways at once: the two bars and their corner. */
export const BothWays: Story = {
  render: (args) => (
    <ScrollArea {...args}>
      <div className="w-[36rem]">
        <Rows rows={ROWS.map((row) => `${row}: ran the tests and read their output, then fixed what failed`)} />
      </div>
      <ScrollBar orientation="horizontal" />
    </ScrollArea>
  ),
};
