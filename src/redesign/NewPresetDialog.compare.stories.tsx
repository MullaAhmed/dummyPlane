import type { Meta, StoryObj } from "@storybook/react-vite";
import { Compare } from "@sb/blocks/Compare";
import { EXAMPLE_FOLDER, examplePresets, preset, withFixtures } from "@sb/fixtures";
import { press } from "@sb/fixtures/agentsArea";
import { BARE_ARG_TYPES, BARE_ARGS, describeRedesign, sceneFixtures, Screen, Stacked } from "@sb/fixtures/redesign";
import { BLANK, NewPresetDialog } from "@/agentPresets/NewPresetDialog";
import { AGENT_PRESET_TEMPLATES } from "@/agentPresets/templates";
import { settingsPageStore } from "@/settings/settingsStore";
import { SettingsPage } from "@/settings/SettingsPage";

const meta: Meta<{ bare: boolean }> = { title: "Redesign/NewPresetDialog", args: BARE_ARGS, argTypes: BARE_ARG_TYPES };

export default meta;
type Story = StoryObj<typeof meta>;

/** The example presets, and one a template made, for its "In this project" tag. */
const PRESETS = { ...examplePresets(), presets: [...examplePresets().presets, preset("a5", "Capture engineer")] };

/** The dialog stands in a frame of its own, the size of its picture. */
const alone = (initial: string, before: string, docs: ReturnType<typeof describeRedesign>): Story => ({
  render: ({ bare }, { id, globals }) =>
    bare ? (
      <NewPresetDialog open initial={initial} templates={AGENT_PRESET_TEMPLATES} presets={PRESETS.presets} cwd={EXAMPLE_FOLDER} onCreateBlank={() => {}} onAdd={() => {}} onClose={() => {}} />
    ) : (
      <Stacked>
        <div className="p-6">
          <Compare before={before} palette={globals.palette}>
            <Screen id={id} globals={globals} width={946} height={764} />
          </Compare>
        </div>
      </Stacked>
    ),
  parameters: {
    pad: 0,
    ...withFixtures(sceneFixtures({ presets: PRESETS })),
    docs: { ...docs, story: { height: "1600px", autoplay: true } },
  },
});

/** A template chosen: the list, and its preview on the right. */
export const Template: Story = alone(
  "frontend-reviewer",
  "preset-template-alone",
  describeRedesign(
    "A template picker: search, chips, compact rows, preview, one action.",
    [
      "One search over the whole dialog, that reads names, skills and jobs; tags that narrow the list by kind",
      "One-line rows, kit on the right, In this repo tag",
      "Preview: four fact tiles, What it loads with a dash for none, on-this-PC check",
      "One lg primary, quiet Cancel, key hints",
    ],
  ),
);

/** The blank preset chosen. */
export const Blank: Story = alone(
  BLANK,
  "preset-blank-alone",
  describeRedesign("A template picker.", ["The blank preset first, then the templates by what they are for"]),
);

/** The same dialog over Settings › Agent presets, opened by its button, the template picked. */
export const OverSettings: Story = {
  render: ({ bare }, { id, globals }) =>
    bare ? (
      <div className="relative h-screen w-screen overflow-hidden">
        <SettingsPage />
      </div>
    ) : (
      <Stacked>
        <div className="p-6">
          <Compare before="preset-in-place" palette={globals.palette}>
            <Screen id={id} globals={globals} />
          </Compare>
        </div>
      </Stacked>
    ),
  play: async ({ args }) => {
    if (!args.bare) return;
    await press("[data-new-preset]");
    await press('[data-template="frontend-reviewer"]');
  },
  parameters: {
    ...withFixtures(sceneFixtures({ presets: PRESETS, apply: () => settingsPageStore.setState({ open: true, section: "agent-presets" }) })),
    docs: { ...describeRedesign("A template picker.", ["The same dialog over Settings › Agent presets"], ["The Settings page alone, without the window's bar and rails around it."]), story: { height: "1320px", autoplay: true } },
  },
};
