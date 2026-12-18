import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent } from "storybook/test";
import { AGENT_IDS } from "@/ipc/pty";
import { EXAMPLE_AGENTS, PROJECT_ID, exampleProjects, fails, withFixtures } from "@sb/fixtures";
import { examplePlugins, inPane, pluginsIpc, seedAccounts } from "@sb/fixtures/settings";
import PluginsSection from "./PluginsSection";
import { notePluginChange } from "./pluginRestart";

const meta = {
  title: "Plugins/PluginsSection",
  component: PluginsSection,
  decorators: [inPane(760)],
  parameters: {
    docs: { story: { height: "800px" } },
    ...withFixtures({ projects: exampleProjects(), ipc: pluginsIpc(), apply: seedAccounts }),
  },
} satisfies Meta<typeof PluginsSection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Presses what `selector` names, once it is drawn. */
const press =
  (...selectors: string[]): Story["play"] =>
  async ({ canvasElement }) => {
    for (const selector of selectors) {
      let found: HTMLElement | null = null;
      for (let i = 0; i < 40 && !found; i++) {
        found = canvasElement.querySelector<HTMLElement>(selector);
        if (!found) await new Promise((r) => setTimeout(r, 50));
      }
      if (found) await userEvent.click(found);
    }
  };

/** The installed plugins, grouped, and the first one's page. */
export const Installed: Story = {};

/** A plugin installed only for other projects. */
export const InstalledElsewhere: Story = { play: press('[data-plugin-row="site-tools@team-plugins"]') };

/** Find plugins to install. */
export const Find: Story = { play: press("[data-add-plugin]") };

/** A found plugin, before it is installed. */
export const FoundOne: Story = { play: press("[data-add-plugin]", '[data-found="release-bot@example-plugins"]') };

/** The marketplaces. */
export const Marketplaces: Story = { play: press("[data-marketplaces-row]") };

/** Agents running from before a change are offered a restart. */
export const RestartOffer: Story = {
  parameters: withFixtures({
    projects: exampleProjects(),
    agents: EXAMPLE_AGENTS,
    ipc: pluginsIpc(),
    apply: () => {
      seedAccounts();
      notePluginChange({ cli: "claude", projectId: PROJECT_ID }, false);
    },
  }),
};

/** Nothing installed yet. */
export const Empty: Story = {
  parameters: withFixtures({ projects: exampleProjects(), ipc: pluginsIpc({ plugins: [], marketplaces: examplePlugins().marketplaces }) }),
};

/** Neither Claude Code nor Codex on this PC. */
export const NoCli: Story = {
  parameters: withFixtures({ projects: exampleProjects(), ipc: { ...pluginsIpc(), list_agents: AGENT_IDS.map((id) => ({ id, available: false })) } }),
};

/** The list still being read. */
export const Loading: Story = {
  parameters: withFixtures({ projects: exampleProjects(), ipc: { ...pluginsIpc(), plugins_list: () => new Promise(() => {}) } }),
};

/** The CLI could not list them. */
export const ReadError: Story = {
  parameters: withFixtures({ projects: exampleProjects(), ipc: { ...pluginsIpc(), plugins_list: fails("io", "claude plugin list exited with code 1.") } }),
};

/** A CLI too old for plugins. */
export const TooOld: Story = {
  parameters: withFixtures({ projects: exampleProjects(), ipc: { ...pluginsIpc(), plugins_list: fails("toolsUnavailable", "claude plugin list is not a command.") } }),
};
