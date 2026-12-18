import type { Meta, StoryObj } from "@storybook/react-vite";
import { canvasStore } from "@/canvas/canvasStore";
import { exampleProjects, fails, withFixtures } from "@sb/fixtures";
import { memoryIpc } from "@sb/fixtures/settings";
import { GroupNotesDialog } from "./GroupNotesDialog";
import { notesStore } from "./notesStore";

/** A canvas whose one group has `attached` notes, as the chooser reads them. */
function canvasWith(attached: string[]) {
  const frame = { id: "g-build", customData: { dummyplane: { notes: attached } } };
  canvasStore.setState({ api: { getSceneElementsIncludingDeleted: () => [frame], updateScene: () => {} } as never });
}

const world = (ipc = memoryIpc(), attached: string[] = ["Roadmap"]) =>
  withFixtures({
    projects: exampleProjects(),
    ipc,
    apply: () => {
      canvasWith(attached);
      notesStore.setState({ attaching: "g-build" });
    },
  });

const meta = {
  title: "Notes/GroupNotesDialog",
  component: GroupNotesDialog,
  parameters: { docs: { story: { height: "520px" } }, ...world() },
} satisfies Meta<typeof GroupNotesDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The project's notes, the group's ticked. */
export const Choose: Story = {};

/** One attached to the group was deleted since. */
export const AttachedGone: Story = { parameters: world(memoryIpc(), ["Roadmap", "Old plan"]) };

/** No note in the project. */
export const NoNotes: Story = { parameters: world(memoryIpc({ notes: [] }), []) };

/** Still reading. */
export const Reading: Story = { parameters: world({ ...memoryIpc(), notes_all: () => new Promise(() => {}) }) };

/** The notes could not be read. */
export const ReadError: Story = { parameters: world({ ...memoryIpc(), notes_all: fails("io", "The notes folder could not be read.") }) };
