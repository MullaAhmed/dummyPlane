import type { Meta, StoryObj } from "@storybook/react-vite";
import { Compare } from "@sb/blocks/Compare";
import { EXAMPLE_FOLDER, examplePresets, preset, withFixtures } from "@sb/fixtures";
import { press } from "@sb/fixtures/agentsArea";
import { BARE_ARG_TYPES, BARE_ARGS, describeRedesign, MOCKUP_ARG_TYPES, MOCKUP_ARGS, sceneFixtures, Screen, Stacked, type MockupSet } from "@sb/fixtures/redesign";
import { BLANK, NewPresetDialog } from "@/agentPresets/NewPresetDialog";
import { AGENT_PRESET_TEMPLATES } from "@/agentPresets/templates";
import { settingsPageStore } from "@/settings/settingsStore";
import { SettingsPage } from "@/settings/SettingsPage";

const meta: Meta<{ mockups: MockupSet; bare: boolean }> = {
  title: "Redesign/NewPresetDialog",
  args: { ...MOCKUP_ARGS, ...BARE_ARGS },
  argTypes: { ...MOCKUP_ARG_TYPES, ...BARE_ARG_TYPES },
  // The dialog's own props are set by each story: only the mock-up folder is a control.
  parameters: { controls: { include: ["mockups"] } },
};

export default meta;
type Story = StoryObj<typeof meta>;

/** The example presets, and one a template made, for its "In this repo" tag. */
const PRESETS = { ...examplePresets(), presets: [...examplePresets().presets, preset("a5", "Capture engineer")] };

/** Today's dialog stands in a frame the size of the mock-up's crop, and tall enough for its own height. */
const alone = (initial: string, mockup: string, docs: ReturnType<typeof describeRedesign>): Story => ({
  render: ({ mockups, bare }, { id, globals }) =>
    bare ? (
      <NewPresetDialog open initial={initial} templates={AGENT_PRESET_TEMPLATES} presets={PRESETS.presets} cwd={EXAMPLE_FOLDER} onCreateBlank={() => {}} onAdd={() => {}} onClose={() => {}} />
    ) : (
      <Stacked>
        <div className="p-6">
          <Compare mockup={`${mockups}/${mockup}`}>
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
  "05-new-preset-template-crop.png",
  describeRedesign(
    "A template picker: search, chips, compact rows, preview, one action.",
    [
      "Search 23 templates; 6px tags: All 23 · General · Fleet roles · Auditors; Runs on by CLI",
      "One-line rows, kit on the right, In this repo tag",
      "Preview: four fact tiles, What it loads with a dash for none, on-this-PC check",
      "One lg primary, quiet Cancel, key hints",
    ],
    ["Codex, Gemini and Grok Build read 0: every template runs on Claude today."],
  ),
);

/** The blank preset chosen. */
export const Blank: Story = alone(
  BLANK,
  "05-new-preset-crop.png",
  describeRedesign("A template picker.", ["The blank preset picks the CLI it runs on, with sign-in state"], ["New behaviour: there is no Runs on picker today."]),
);

/** The same dialog over Settings › Agent presets, opened by its button, the template picked. */
export const OverSettings: Story = {
  render: ({ mockups, bare }, { id, globals }) =>
    bare ? (
      <div className="relative h-screen w-screen overflow-hidden">
        <SettingsPage />
      </div>
    ) : (
      <Stacked>
        <div className="p-6">
          <Compare mockup={`${mockups}/05-new-preset-template.png`}>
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
    docs: { ...describeRedesign("A template picker.", ["The same dialog over Settings › Agent presets"], ["Today's side is the Settings page alone, without the window's title bar, tabs and rail around it."]), story: { height: "1320px", autoplay: true } },
  },
};
