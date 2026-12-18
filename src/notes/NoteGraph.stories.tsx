import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_NOTES, inPane } from "@sb/fixtures/settings";
import { NoteGraph } from "./NoteGraph";

const meta = {
  title: "Notes/NoteGraph",
  component: NoteGraph,
  args: { notes: EXAMPLE_NOTES, current: "Roadmap", onOpen: () => {} },
  decorators: [inPane(520, 720)],
  parameters: { docs: { story: { height: "560px" } } },
} satisfies Meta<typeof NoteGraph>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The notes and their links, the current one lit. */
export const Linked: Story = {};

/** None picked. */
export const NoCurrent: Story = { args: { current: null } };

/** Many notes. */
export const Many: Story = {
  args: {
    current: "Note 1",
    notes: Array.from({ length: 24 }, (_, i) => ({ name: `Note ${i + 1}`, version: "v1", text: `[[Note ${((i * 5) % 24) + 1}]] [[Note ${((i * 7) % 24) + 1}]]` })),
  },
};
