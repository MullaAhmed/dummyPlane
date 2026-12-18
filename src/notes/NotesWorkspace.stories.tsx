import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { PROJECT_ID, exampleProjects, fails, withFixtures } from "@sb/fixtures";
import { inPane, memoryIpc } from "@sb/fixtures/settings";
import NotesWorkspace from "./NotesWorkspace";
import { forgetNotesSessions } from "./notesSession";

/** The open note lives in a module's own Map: each story starts without one. */
const world = (ipc = memoryIpc()) => withFixtures({ projects: exampleProjects(), ipc, apply: forgetNotesSessions });

const meta = {
  title: "Notes/NotesWorkspace",
  component: NotesWorkspace,
  args: { projectId: PROJECT_ID },
  decorators: [inPane(760)],
  parameters: { docs: { story: { height: "800px" } }, ...world() },
} satisfies Meta<typeof NotesWorkspace>;

export default meta;
type Story = StoryObj<typeof meta>;

async function openNote(canvasElement: HTMLElement, name: string) {
  const canvas = within(canvasElement);
  await userEvent.click(await canvas.findByTitle(name));
  return canvas;
}

/** The list, none picked. */
export const NonePicked: Story = {};

/** A note read, with what links to it. */
export const Reading: Story = {
  play: async ({ canvasElement }) => {
    await openNote(canvasElement, "Roadmap");
  },
};

/** The same note in the editor. */
export const Editing: Story = {
  play: async ({ canvasElement }) => {
    const canvas = await openNote(canvasElement, "Sign-in");
    await userEvent.click(canvas.getByRole("tab", { name: "Edit" }));
  },
};

/** The notes and their links. */
export const Graph: Story = {
  play: async ({ canvasElement }) => {
    const canvas = await openNote(canvasElement, "Roadmap");
    await userEvent.click(canvas.getByRole("tab", { name: "Graph" }));
  },
};

/** A new note being named, with a name that is not allowed. */
export const BadName: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "New note" }));
    await userEvent.type(await canvas.findByRole("textbox", { name: /Name/ }), "bad/name{Enter}");
  },
};

/** No note yet. */
export const Empty: Story = { parameters: world(memoryIpc({ notes: [] })) };

/** Still reading. */
export const Loading: Story = { parameters: world({ ...memoryIpc(), notes_all: () => new Promise(() => {}) }) };

/** The folder could not be read. */
export const ReadError: Story = { parameters: world({ ...memoryIpc(), notes_all: fails("io", "The notes folder could not be read.") }) };
