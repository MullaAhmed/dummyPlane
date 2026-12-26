import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { press } from "@sb/fixtures/agentsArea";
import { libraryIpc } from "@sb/fixtures/library";
import { settingsWorld } from "@sb/fixtures/settings";
import { LibraryHost, LibraryWorkspace } from "./LibraryPage";
import { libraryPageStore } from "./libraryPageStore";
import type { LibrarySectionId } from "./sectionIds";

/** The Library: presets, fleet types, skills, plugins and what is shared, in one layout. */
const meta = {
  title: "Library/LibraryPage",
  component: LibraryWorkspace,
  decorators: [
    (Story) => (
      <div className="relative w-full" style={{ height: 820 }}>
        <Story />
      </div>
    ),
  ],
  parameters: { pad: 0, docs: { story: { height: "820px", autoplay: true } } },
} satisfies Meta<typeof LibraryWorkspace>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The page on one section, the example project's data in every one. */
function on(section: LibrarySectionId, open = false) {
  const world = settingsWorld();
  return withFixtures({
    ...world,
    ipc: { ...world.ipc, ...libraryIpc() },
    apply: async () => {
      await world.apply?.();
      libraryPageStore.setState({ open, section });
    },
  });
}

export const Presets: Story = { parameters: on("presets") };

/** A template chosen: read whole before it is added. */
export const PresetTemplate: Story = { parameters: on("presets"), play: () => press('[data-template="skill-scout"]') };

export const FleetTypes: Story = { parameters: on("fleets") };

/** A fleet type's template, the same way. */
export const FleetTemplate: Story = { parameters: on("fleets"), play: () => press("[data-kit-group=templates] [data-template]") };

export const Skills: Story = { parameters: on("skills") };

export const Plugins: Story = { parameters: on("plugins") };

/** A plugin one could install, beside the search. */
export const PluginOnOffer: Story = { parameters: on("plugins"), play: () => press("[data-found]") };

export const Shared: Story = { parameters: on("shared") };

/** Over Home, with a bar of its own. */
export const OnHome: Story = { render: () => <LibraryHost />, parameters: on("plugins", true) };
