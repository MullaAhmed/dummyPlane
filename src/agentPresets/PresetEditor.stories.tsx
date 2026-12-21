import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { EXAMPLE_FOLDER, PROJECT_ID, examplePresets, exampleProjects, preset, withFixtures } from "@sb/fixtures";
import { MISSING_ITEMS, MISSING_PRESET, exampleExtensions, inPane, presetIpc } from "@sb/fixtures/settings";
import { Choice, PresetEditor } from "./PresetEditor";
import type { AgentPreset, PresetMissing } from "./types";

const PRESETS = examplePresets().presets;

const meta = {
  title: "Presets/PresetEditor",
  component: PresetEditor,
  args: {
    projectId: PROJECT_ID,
    preset: PRESETS[0],
    isDefault: true,
    isSubagentDefault: false,
    cwd: EXAMPLE_FOLDER,
    lists: { state: "ready", data: exampleExtensions() },
    onRetryLists: () => {},
    missing: [] as PresetMissing[],
    fresh: false,
    onFreshDone: () => {},
    onDuplicate: () => {},
    onDelete: () => {},
  },
  decorators: [inPane(820, 800)],
  parameters: {
    docs: { story: { height: "860px" } },
    ...withFixtures({ projects: exampleProjects(), presets: examplePresets(), ipc: presetIpc() }),
  },
} satisfies Meta<typeof PresetEditor>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One preset's kit (a row of it in the project's set) on its page. */
const only = (p: AgentPreset) => withFixtures({ projects: exampleProjects(), presets: { presets: [p], defaultId: null, subagentDefaultId: null }, ipc: presetIpc() });

/** The default preset, everything it takes filled. */
export const ClaudePreset: Story = {};

/** A Codex preset: its listed model and effort, what Codex does not take folded at the foot. */
export const CodexPreset: Story = {
  args: { preset: PRESETS[3], isDefault: false },
  parameters: withFixtures({
    projects: exampleProjects(),
    presets: examplePresets(),
    ipc: { ...presetIpc(), agent_models: [{ id: "gpt-6-sol", label: "GPT-6-Sol", efforts: ["low", "medium", "high"] }] },
  }),
};

/** Nothing on, no description: each kind says None and the field offers one. */
export const EmptyPreset: Story = { args: { preset: preset("e1", "New preset"), isDefault: false }, parameters: only(preset("e1", "New preset")) };

/** A description from the first line of its instructions, said as such. */
export const DerivedDescription: Story = {
  args: { preset: preset("d1", "Docs fixer", { instructions: "# Fix what drifted\nOne page at a time." }), isDefault: false },
  parameters: only(preset("d1", "Docs fixer", { instructions: "# Fix what drifted\nOne page at a time." })),
};

/** Both marks. */
export const BothDefaults: Story = { args: { isDefault: true, isSubagentDefault: true } };

/** Things this PC lacks, counted in the head and said under each kind. */
export const MissingItems: Story = {
  args: { preset: MISSING_PRESET, missing: [...MISSING_ITEMS] },
  parameters: only(MISSING_PRESET),
};

/** The lists still being read. */
export const ListsLoading: Story = { args: { lists: { state: "loading" } } };

/** A name already taken: refused, under the field. */
export const NameTaken: Story = {
  play: async ({ canvasElement }) => {
    const name = await within(canvasElement).findByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Design reviewer{Enter}");
  },
};

/** A preset just created: its name field focused and selected. */
export const Fresh: Story = { args: { preset: PRESETS[1], isDefault: false, isSubagentDefault: true, fresh: true } };

/** The editor's own picker (`Choice`), which Fleets and the defaults use too, open. */
export const ChoiceOpen: Story = {
  render: () => (
    <div className="p-4">
      <Choice id="choice" value="high" options={[{ value: "low", label: "Low" }, { value: "high", label: "High" }]} onChange={() => {}} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("combobox"));
  },
};
