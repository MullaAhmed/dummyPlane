import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { nodeRecord, seedRecords } from "@sb/fixtures/nodes";
import { editPanelStore } from "@/canvas/editPanel";
import { EditButton } from "./EditButton";

const agents = [{ id: "eb", name: "Hulk", state: "ready" as const }];

const meta = {
  title: "Nodes/Terminal/EditButton",
  component: EditButton,
  args: { nodeId: "eb" },
  parameters: { ...withFixtures({ agents }), docs: { story: { height: "90px" } } },
} satisfies Meta<typeof EditButton>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Named after its node in the tooltip. */
export const Default: Story = {};
/** Its panel open: pressed. */
export const PanelOpen: Story = { parameters: withFixtures({ agents, apply: () => editPanelStore.setState({ openFor: "eb" }) }) };
/** A Fleet's. */
export const Fleet: Story = { args: { nodeId: "f-eb" }, parameters: withFixtures({ apply: () => seedRecords({ "f-eb": nodeRecord("fleet", { name: "Atlas" }) }) }) };
