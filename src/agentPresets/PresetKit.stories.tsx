import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent } from "storybook/test";
import { EXAMPLE_FOLDER, PROJECT_ID, examplePresets, exampleProjects, preset, withFixtures } from "@sb/fixtures";
import { MISSING_ITEMS, MISSING_PRESET, exampleExtensions, inCard, presetIpc } from "@sb/fixtures/settings";
import { PresetKit } from "./PresetKit";
import type { AgentPreset, PresetMissing } from "./types";

const meta = {
  title: "Presets/PresetKit",
  component: PresetKit,
  args: {
    projectId: PROJECT_ID,
    preset: examplePresets().presets[0],
    cwd: EXAMPLE_FOLDER,
    lists: { state: "ready", data: exampleExtensions() },
    onRetryLists: () => {},
    missing: [] as PresetMissing[],
  },
  decorators: [inCard(720)],
  parameters: {
    docs: { story: { height: "640px" } },
    ...withFixtures({ projects: exampleProjects(), presets: examplePresets(), ipc: presetIpc() }),
  },
} satisfies Meta<typeof PresetKit>;

export default meta;
type Story = StoryObj<typeof meta>;

const only = (p: AgentPreset) => withFixtures({ projects: exampleProjects(), presets: { presets: [p], defaultId: null, subagentDefaultId: null }, ipc: presetIpc() });

/** Opens a kind's whole list. */
const edit =
  (kind: string): Story["play"] =>
  async ({ canvasElement }) => {
    const button = canvasElement.querySelector<HTMLElement>(`[data-kit-edit="${kind}"]`);
    if (button) await userEvent.click(button);
  };

/** What is on, by kind. */
export const Names: Story = {};

/** A plugin's own items follow it, quieter. */
export const WithPluginItems: Story = {
  args: {
    preset: preset("p1", "Design reviewer", { plugins: ["design-kit@example-plugins"] }),
    lists: {
      state: "ready",
      data: {
        ...exampleExtensions(),
        skills: [...exampleExtensions().skills, { id: "design-kit:audit", name: "design-kit:audit", source: "plugin", enabled: true, fixed: "plugin", plugin: "design-kit@example-plugins" }],
      },
    },
  },
  parameters: only(preset("p1", "Design reviewer", { plugins: ["design-kit@example-plugins"] })),
};

/** Nothing on. */
export const Nothing: Story = { args: { preset: preset("e1", "New preset") }, parameters: only(preset("e1", "New preset")) };

/** Names this folder lacks, each with why and an install where there is one. */
export const Missing: Story = { args: { preset: MISSING_PRESET, missing: [...MISSING_ITEMS] }, parameters: only(MISSING_PRESET) };

/** The skills' list open: what is on first. */
export const SkillsPicker: Story = { play: edit("skills") };

/** The plugins' list open, with its link to Settings' Plugins. */
export const PluginsPicker: Story = { play: edit("plugins") };

/** The list open while the folder is read. */
export const PickerLoading: Story = { args: { lists: { state: "loading" } }, play: edit("skills") };

/** The list could not be read. */
export const PickerError: Story = { args: { lists: { state: "error", message: "claude could not list the folder's extensions." } }, play: edit("skills") };
