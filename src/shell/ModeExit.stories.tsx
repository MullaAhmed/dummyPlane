import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { seedCanvasView } from "@sb/fixtures/shell";
import { ModeExit } from "./ModeExit";

const inMode = (mode: "zen" | "reading" | null) => withFixtures({ apply: () => seedCanvasView({ mode }) });

const meta = {
  title: "Shell/ModeExit",
  component: ModeExit,
  // It stands at the top right of the project view, under the bars.
  render: () => (
    <div className="relative h-40 w-full">
      <ModeExit />
    </div>
  ),
  parameters: { pad: 0, docs: { story: { height: "160px" } } },
} satisfies Meta<typeof ModeExit>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Zen (Alt+Z) hides the tools: the way out. */
export const Zen: Story = { parameters: inMode("zen") };
/** Reading (Alt+R) makes the canvas read-only. */
export const Reading: Story = { parameters: inMode("reading") };
/** No mode: nothing is drawn. */
export const NoMode: Story = { parameters: inMode(null) };
