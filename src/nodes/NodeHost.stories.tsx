import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ExcalidrawEmbeddableElement, NonDeleted } from "@excalidraw/excalidraw/element/types";
import { withFixtures } from "@sb/fixtures";
import { NodeBox, nodeRecord, seedRecords } from "@sb/fixtures/nodes";
import { createNodeElement } from "@/canvas/nodeElement";
import { NodeHost } from "./NodeHost";

/** The element the canvas hands it: `customData.kind` names the node's kind. */
const element = (id: string, stored?: string) => {
  const made = createNodeElement("note", { x: 0, y: 0 });
  return { ...made, id, customData: stored ? { kind: stored } : made.customData } as NonDeleted<ExcalidrawEmbeddableElement>;
};

const meta = {
  title: "Nodes/NodeHost",
  component: NodeHost,
  args: { element: element("nh-note") },
  render: (args) => (
    <NodeBox width={320} height={200}>
      <NodeHost {...args} />
    </NodeBox>
  ),
  parameters: {
    ...withFixtures({ apply: () => seedRecords({ "nh-note": nodeRecord("note", { text: "Routed by the element's link" }) }) }),
    docs: { story: { height: "260px" } },
  },
} satisfies Meta<typeof NodeHost>;

export default meta;
type Story = StoryObj<typeof meta>;

/** It draws the node of the element's kind: here a quick note. */
export const ByKind: Story = {};
/** A kind it does not know. */
export const UnknownKind: Story = { args: { element: element("nh-unknown", "mystery") } };
