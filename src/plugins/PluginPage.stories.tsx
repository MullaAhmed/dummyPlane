import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { PROJECT_ID, exampleProjects, withFixtures } from "@sb/fixtures";
import { examplePlugins, inPane, pluginsIpc } from "@sb/fixtures/settings";
import { PluginPage } from "./PluginPage";
import { usePlugins } from "./pluginsStore";

const { plugins, marketplaces } = examplePlugins();
const WHERE = { cli: "claude", projectId: PROJECT_ID } as const;

const meta = {
  title: "Plugins/PluginPage",
  component: PluginPage,
  args: { held: [{ where: WHERE, plugin: plugins[0], marketplace: marketplaces[0] }], onMarketplaces: () => {} },
  decorators: [inPane(760, 760)],
  parameters: {
    docs: { story: { height: "800px" } },
    ...withFixtures({ projects: exampleProjects(), ipc: pluginsIpc() }),
  },
} satisfies Meta<typeof PluginPage>;

export default meta;
type Story = StoryObj<typeof meta>;

const state = (patch: Partial<ReturnType<typeof usePlugins.getState>>) =>
  withFixtures({ projects: exampleProjects(), ipc: pluginsIpc(), apply: () => usePlugins.setState(patch) });

/** On in every project: what it brings, where it comes from. */
export const On: Story = {};

/** Off in this project, installed for two. */
export const OffHere: Story = { args: { held: [{ where: WHERE, plugin: plugins[1] }] } };

/** Installed only for other projects: install it here. */
export const Elsewhere: Story = { args: { held: [{ where: WHERE, plugin: plugins[2], marketplace: marketplaces[1] }] } };

/** Comes with the CLI: nothing to switch. */
export const BuiltIn: Story = { args: { held: [{ where: WHERE, plugin: plugins[3], marketplace: marketplaces[2] }] } };

/** A state that only shows. */
export const StateOnly: Story = { args: { held: [{ where: WHERE, plugin: { ...plugins[0], can: { ...plugins[0].can, switchHere: false, switchEverywhere: false } } }] } };

/** Two tools have it, and the one with no command to switch kept it on: "Advanced" says each. */
export const InTwoTools: Story = {
  args: {
    held: [
      { where: WHERE, plugin: { ...plugins[0], on: false, onEverywhere: false }, marketplace: marketplaces[0] },
      { where: { cli: "codex", projectId: PROJECT_ID }, plugin: { ...plugins[0], version: "2.3.1", can: { switchHere: false, switchEverywhere: false, update: false, remove: true } }, marketplace: marketplaces[0] },
    ],
  },
  play: async ({ canvasElement }) => void (await userEvent.click(await within(canvasElement).findByRole("button", { name: "Advanced" }))),
};

/** Updating. */
export const Updating: Story = { parameters: state({ busy: { claude: { do: "update", id: plugins[0].id, places: ["everywhere"] } } }) };

/** A switch on its way. */
export const Switching: Story = { parameters: state({ busy: { claude: { do: "switch", id: plugins[0].id, on: false, place: "here" } } }) };

/** A change that needs the person's yes, in a terminal. */
export const NeedsTerminal: Story = {
  parameters: state({ problem: { claude: { action: { do: "update", id: plugins[0].id, places: ["everywhere"] }, result: { status: "needsTerminal", command: "claude plugin update design-kit@example-plugins" } } } }),
};

/** A change that failed, with what to do. */
export const Failed: Story = {
  parameters: state({ problem: { claude: { action: { do: "update", id: plugins[0].id, places: ["everywhere"] }, result: { status: "failed", reason: "offline", message: "Could not reach github.com." } } } }),
};

/** Removing: what goes, and whether to keep its data. */
export const RemoveDialog: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("button", { name: "Remove" }));
  },
};

/** A long description and many names: the first twelve, then how many more. */
export const ManyItems: Story = {
  args: {
    held: [{ where: WHERE, plugin: {
      ...plugins[0],
      name: "a-plugin-with-a-rather-long-name-that-has-to-be-cut-somewhere",
      brings: [{ kind: "skills", items: Array.from({ length: 30 }, (_, i) => ({ name: `skill-number-${i + 1}` })) }],
    } }],
  },
};
