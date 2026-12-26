import type { Meta, StoryObj } from "@storybook/react-vite";
import { Compare } from "@sb/blocks/Compare";
import { EXAMPLE_FOLDER, examplePresets, preset, withFixtures } from "@sb/fixtures";
import { press } from "@sb/fixtures/agentsArea";
import { BARE_ARG_TYPES, BARE_ARGS, describeRedesign, sceneFixtures, Screen, Stacked } from "@sb/fixtures/redesign";
import { TemplatePage } from "@/agentPresets/TemplatePage";
import { AGENT_PRESET_TEMPLATES } from "@/agentPresets/templates";
import { LibraryHost } from "@/libraryPage/LibraryPage";
import { libraryPageStore } from "@/libraryPage/libraryPageStore";

/** The New preset dialog, before; the template's page in the Library that took its place, now. */
const meta: Meta<{ bare: boolean }> = { title: "Redesign/NewPresetDialog", args: BARE_ARGS, argTypes: BARE_ARG_TYPES };

export default meta;
type Story = StoryObj<typeof meta>;

/** The example presets, and one a template made, for its "In this project" tag. */
const PRESETS = { ...examplePresets(), presets: [...examplePresets().presets, preset("a5", "Capture engineer")] };

/** The page stands in a frame of its own, the size of the dialog's picture. */
const alone = (initial: string, before: string, docs: ReturnType<typeof describeRedesign>): Story => ({
  render: ({ bare }, { id, globals }) =>
    bare ? (
      <div className="flex h-screen">
        <TemplatePage template={AGENT_PRESET_TEMPLATES.find((x) => x.id === initial)!} presets={PRESETS.presets} cwd={EXAMPLE_FOLDER} onAdd={() => {}} />
      </div>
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

/** A template, read before it is added. */
export const Template: Story = alone(
  "frontend-reviewer",
  "preset-template-alone",
  describeRedesign("A template read as the preset it makes.", ["The same head and parts as a preset's own page", "What it loads by name, and what this PC lacks of it", "One button: Add to this project"]),
);

/** In its place: a row of the presets' list, not a dialog over it. */
export const InTheLibrary: Story = {
  render: ({ bare }, { id, globals }) =>
    bare ? (
      <div className="relative h-screen w-screen overflow-hidden">
        <LibraryHost />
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
    await press('[data-template="frontend-reviewer"]');
  },
  parameters: {
    ...withFixtures(sceneFixtures({ presets: PRESETS, apply: () => libraryPageStore.setState({ open: true, section: "presets" }) })),
    docs: { ...describeRedesign("The templates in the list itself.", ["One list, one search, no dialog"], ["The Library alone, without the window's bar and rails around it."]), story: { height: "1320px", autoplay: true } },
  },
};
