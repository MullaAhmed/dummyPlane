import type { Meta, StoryObj } from "@storybook/react-vite";
import { forgetNotesSessions } from "@/notes/notesSession";
import { PROJECT_ID, exampleProjects, withFixtures } from "@sb/fixtures";
import { memoryIpc, seedSuggestions } from "@sb/fixtures/settings";
import MemoryWorkspace from "./MemoryWorkspace";
import { memoryStore, type MemoryView } from "./memoryStore";

/** The Memory tab on one of its views. */
const on = (view: MemoryView, ipc = memoryIpc(), suggestions?: Parameters<typeof seedSuggestions>[0]) =>
  withFixtures({
    projects: exampleProjects(),
    ipc,
    apply: () => {
      forgetNotesSessions();
      memoryStore.setState({ view });
      seedSuggestions(suggestions);
    },
  });

const meta = {
  title: "Memory/MemoryWorkspace",
  component: MemoryWorkspace,
  args: { projectId: PROJECT_ID },
  decorators: [
    (Story) => (
      <div className="relative w-full" style={{ height: 820 }}>
        <Story />
      </div>
    ),
  ],
  parameters: { pad: 0, docs: { story: { height: "820px" } }, ...on("overview") },
} satisfies Meta<typeof MemoryWorkspace>;

export default meta;
type Story = StoryObj<typeof meta>;

/** What memory holds, and what a launch reads. */
export const Overview: Story = {};

/** The standing instructions, the project's and every project's. */
export const Instructions: Story = { parameters: on("instructions") };

/** What agents learned. */
export const Learned: Story = { parameters: on("learned") };

/** The project's notes. */
export const Notes: Story = { parameters: on("notes") };

/** Suggestions waiting, counted on their tab. */
export const Suggestions: Story = { parameters: on("suggestions") };

/** Nothing written or learned yet. */
export const Empty: Story = { parameters: on("overview", memoryIpc({ facts: [], instructions: "", notes: [] }), []) };
