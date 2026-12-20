import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { EXAMPLE_FOLDER, examplePresets, exampleProjects, preset, withFixtures } from "@sb/fixtures";
import { MISSING_ITEMS, presetIpc } from "@sb/fixtures/settings";
import { BLANK, NewPresetDialog } from "./NewPresetDialog";
import { AGENT_PRESET_TEMPLATES } from "./templates";

const meta = {
  title: "Presets/NewPresetDialog",
  component: NewPresetDialog,
  args: {
    open: true,
    initial: BLANK,
    templates: AGENT_PRESET_TEMPLATES,
    presets: examplePresets().presets,
    cwd: EXAMPLE_FOLDER,
    onCreateBlank: () => {},
    onAdd: () => {},
    onClose: () => {},
  },
  parameters: {
    docs: { story: { height: "760px" } },
    ...withFixtures({ projects: exampleProjects(), ipc: presetIpc() }),
  },
} satisfies Meta<typeof NewPresetDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The blank preset, chosen first. */
export const Blank: Story = {};

/** A template read before it is added: its kit, model and instructions. */
export const Template: Story = { args: { initial: AGENT_PRESET_TEMPLATES[0].id } };

/** A template this PC lacks parts of. */
export const TemplateWithMissing: Story = {
  args: { initial: AGENT_PRESET_TEMPLATES[0].id },
  parameters: withFixtures({ projects: exampleProjects(), ipc: { ...presetIpc(), agent_preset_missing: MISSING_ITEMS } }),
};

/** The repo already has one of that name: the next free name is said. */
export const TemplateAlreadyHere: Story = {
  args: { initial: AGENT_PRESET_TEMPLATES[0].id, presets: [preset("t1", AGENT_PRESET_TEMPLATES[0].preset.name)] },
};

/** A search that matches nothing: nothing to add. */
export const SearchNoMatch: Story = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.type(await body.findByRole("textbox"), "zzzz");
  },
};
