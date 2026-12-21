import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT, withFixtures } from "@sb/fixtures";
import { NodeBox, nodeRecord, seedRecords } from "@sb/fixtures/nodes";
import { canvasStore } from "@/canvas/canvasStore";
import { NoteNode } from "./NoteNode";

const agents = [{ id: "nt-hulk", name: "Hulk", state: "working" as const }];
const note = (text: string, extra: { host?: boolean; away?: boolean; selected?: boolean } = {}) =>
  withFixtures({
    agents: extra.host === false ? [] : agents,
    apply: () => {
      seedRecords({ "note-1": nodeRecord("note", { text }) });
      canvasStore.setState((s) => ({
        noteHosts: (extra.host === false ? {} : { "note-1": "nt-hulk" }) as Record<string, string>,
        ...(extra.away ? { nodeRects: { "nt-hulk": { x: 0, y: 0, width: 720, height: 440 }, "note-1": { x: 4000, y: 2000, width: 280, height: 200 } } } : {}),
        ...(extra.selected ? { view: { ...s.view, selectedIds: ["note-1"] } } : {}),
      }));
    },
  });
const TEXT = "Fix login redirect\nRead the auth code\nPatch the guard";

const meta = {
  title: "Nodes/Note/NoteNode",
  component: NoteNode,
  args: { nodeId: "note-1" },
  render: (args) => (
    <NodeBox width={280} height={200}>
      <NoteNode {...args} />
    </NodeBox>
  ),
  parameters: { ...note(TEXT), docs: { story: { height: "260px" } } },
} satisfies Meta<typeof NoteNode>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Beside an agent: its title names it. */
export const Hosted: Story = {};
/** Its host closed: it stands alone, said in its title's hint. */
export const Alone: Story = { parameters: note(TEXT, { host: false }) };
/** Nothing written yet. */
export const Empty: Story = { parameters: note("") };
/** A long text scrolls. */
export const Long: Story = { parameters: note(Array.from({ length: 6 }, (_, i) => `${i + 1}. ${LONG_TEXT}`).join("\n\n")) };
/** Selected. */
export const Selected: Story = { parameters: note(TEXT, { selected: true }) };
/** Dragged far from its host: it offers to go back beside it. */
export const Away: Story = { parameters: note(TEXT, { away: true }) };
