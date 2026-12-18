import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_NOTES, inPane } from "@sb/fixtures/settings";
import { NoteReader } from "./NoteReader";

const NOTES = EXAMPLE_NOTES.map(({ name }) => ({ name }));

const meta = {
  title: "Notes/NoteReader",
  component: NoteReader,
  args: { text: EXAMPLE_NOTES[0].text, notes: NOTES, onOpen: () => {}, onCreate: () => {} },
  decorators: [inPane(480, 640)],
  parameters: { docs: { story: { height: "520px" } } },
} satisfies Meta<typeof NoteReader>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Headings, links to notes (one not written yet), a task list, a quote. */
export const LinksAndTasks: Story = {};

/** A code block and a numbered list. */
export const CodeBlock: Story = { args: { text: EXAMPLE_NOTES[1].text } };

/** Inset, as the instructions' preview shows it. */
export const Inset: Story = { args: { inset: true, text: "- Answer in short sentences.\n- Commit messages follow **conventional commits**." } };

/** An empty note. */
export const Empty: Story = { args: { text: "" } };
