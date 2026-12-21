import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect } from "react";
import { withFixtures } from "@sb/fixtures";
import { seedView, wire } from "@sb/fixtures/canvasScene";
import { canvasStore } from "@/canvas/canvasStore";
import { wireActivityStore } from "@/canvas/wireActivity";
import { WireActivity } from "./WireActivity";

const WIRES = [
  wire("w1", "fleet", "a", [[120, 140], [360, 140], [360, 60], [600, 60]]),
  wire("w2", "fleet", "b", [[120, 140], [600, 140]], { stroke: "dashed", talk: true }),
  wire("w3", "fleet", "c", [[120, 140], [360, 140], [360, 220], [600, 220]], { stroke: "dotted" }),
];

const Ends = () => (
  <>
    {[[20, 115], [600, 35], [600, 115], [600, 195]].map(([left, top]) => (
      <div key={`${left}-${top}`} className="absolute h-12 w-24 rounded-lg border border-dp-line bg-dp-surface" style={{ left, top }} />
    ))}
  </>
);

const send = () =>
  wireActivityStore.setState({ pulses: { a: { direction: "toAgent", at: Date.now(), fleetId: "fleet" }, c: { direction: "toFleet", at: Date.now(), fleetId: "fleet" } } });

const world = (picked: string | null) =>
  withFixtures({
    apply: () => {
      seedView();
      canvasStore.setState({ wires: WIRES, activeNode: picked });
    },
  });

/** Sends the messages again and again: a light runs once, then fades. */
function Sending() {
  useEffect(() => {
    send();
    const timer = setInterval(send, 1600);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="relative h-72 w-full">
      <Ends />
      <WireActivity />
    </div>
  );
}

const meta = {
  title: "Canvas/WireActivity",
  component: WireActivity,
  render: () => (
    <div className="relative h-72 w-full">
      <Ends />
      <WireActivity />
    </div>
  ),
  parameters: { pad: 0, ...world("fleet") },
} satisfies Meta<typeof WireActivity>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The picked node's lines, solid, dashed and dotted. */
export const Picked: Story = {};
/** Messages passing: a light runs along the wire. */
export const Messages: Story = { render: () => <Sending />, parameters: world(null) };
/** Quiet, nothing picked: nothing is drawn. */
export const Quiet: Story = { parameters: world(null) };
