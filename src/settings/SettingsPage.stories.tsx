import type { Meta, StoryObj } from "@storybook/react-vite";
import { updatesStore } from "@/app/updates";
import { withFixtures } from "@sb/fixtures";
import { settingsWorld } from "@sb/fixtures/settings";
import { SettingsHost, SettingsPage, SettingsWorkspace } from "./SettingsPage";
import type { SettingsSectionId } from "./sections";
import { settingsPageStore } from "./settingsStore";

/** The floating page stands in the work area: it needs the view's height around it. */
const meta = {
  title: "Settings/SettingsPage",
  component: SettingsPage,
  decorators: [
    (Story) => (
      <div className="relative w-full" style={{ height: 820 }}>
        <Story />
      </div>
    ),
  ],
  parameters: { pad: 0, docs: { story: { height: "820px" } } },
} satisfies Meta<typeof SettingsPage>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The page open on one section, the example project's data in every one. */
function on(section: SettingsSectionId, extra: () => void = () => {}) {
  const world = settingsWorld();
  return withFixtures({
    ...world,
    apply: async () => {
      await world.apply?.();
      settingsPageStore.setState({ open: true, section });
      extra();
    },
  });
}

/** General: alerts, the canvas, updates and help. */
export const General: Story = { parameters: on("general") };

/** An update is waiting. */
export const GeneralUpdateAvailable: Story = { parameters: on("general", () => updatesStore.setState({ available: { version: "1.0.0", notes: "" } })) };

/** Themes: the two themes, the background and the glass sliders. */
export const Themes: Story = { parameters: on("themes") };

/** Themes over a picture: the page is a frosted pane, and the background's Dim shows too. */
export const ThemesOverPicture: Story = { parameters: on("themes"), globals: { ground: "aurora" } };

/** Agents: what a launch starts, sub-agents, the model router. */
export const Agents: Story = { parameters: on("agents") };

/** Agent presets, the Default on its page. */
export const AgentPresets: Story = { parameters: on("agent-presets") };

/** Fleet types. */
export const Fleets: Story = { parameters: on("fleets") };

/** The project's skills. */
export const Skills: Story = { parameters: on("skills") };

/** The CLIs' plugins. */
export const Plugins: Story = { parameters: on("plugins") };

/** The menus' editor. */
export const Menus: Story = { parameters: on("menus") };

/** As the project's Settings tab: no bar of its own over the sections. */
export const WorkspaceTab: Story = {
  render: () => <SettingsWorkspace />,
  parameters: on("general"),
};

/** On the home screen: under the title bar, spanning the window. */
export const OnHome: Story = {
  render: () => <SettingsHost home />,
  parameters: on("general"),
};
