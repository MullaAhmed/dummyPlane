import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { seedCanvasView } from "@sb/fixtures/shell";
import { ZoomControl } from "./ZoomControl";

const at = (zoom: number) => withFixtures({ apply: () => seedCanvasView({ zoom }) });

const meta = {
  title: "Shell/ZoomControl",
  component: ZoomControl,
  render: () => (
    <div className="w-max">
      <ZoomControl />
    </div>
  ),
  parameters: { docs: { story: { height: "100px" } } },
} satisfies Meta<typeof ZoomControl>;

export default meta;
type Story = StoryObj<typeof meta>;

/** At 100 %. */
export const Full: Story = { parameters: at(1) };
/** Zoomed out, as a canvas of many terminals. */
export const ZoomedOut: Story = { parameters: at(0.56) };
/** The largest the canvas goes: the figure still fits. */
export const Largest: Story = { parameters: at(30) };
