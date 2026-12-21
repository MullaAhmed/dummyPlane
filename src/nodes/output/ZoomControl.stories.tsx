import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen, userEvent, within } from "storybook/test";
import { ZoomControl } from "./ZoomControl";

/** The control keeps no zoom of its own: the story holds it, so the buttons answer as in a header. */
function Held({ zoom: start }: { zoom: number }) {
  const [zoom, setZoom] = useState(start);
  return (
    <div className="dp-glass-strong flex w-max rounded-lg p-1">
      <ZoomControl zoom={zoom} onZoom={setZoom} />
    </div>
  );
}

const meta = {
  title: "Nodes/Output/ZoomControl",
  component: ZoomControl,
  args: { zoom: 1, onZoom: () => {} },
  render: ({ zoom }) => <Held key={zoom} zoom={zoom} />,
  parameters: { docs: { story: { height: "120px" } } },
} satisfies Meta<typeof ZoomControl>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 100%, where every output starts. */
export const Default: Story = {};
/** The least, 50%: "−" is off. */
export const Smallest: Story = { args: { zoom: 0.5 } };
/** The most, 200%: "+" is off. */
export const Largest: Story = { args: { zoom: 2 } };
/** Where a pinch left it, between two steps: the next press goes to a tenth. */
export const OffStep: Story = { args: { zoom: 1.07 } };
/** The percentage is a button: it gives 100% back, and its hint says so. */
export const Hint: Story = {
  args: { zoom: 1.5 },
  play: async ({ canvasElement }) => {
    await userEvent.hover(within(canvasElement).getByRole("button", { name: /150%/ }));
    await screen.findByRole("tooltip");
  },
};
