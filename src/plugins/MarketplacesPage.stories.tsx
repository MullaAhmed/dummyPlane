import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { PROJECT_ID, exampleProjects, withFixtures } from "@sb/fixtures";
import { examplePlugins, inPane, pluginsIpc } from "@sb/fixtures/settings";
import { MarketplacesPage } from "./MarketplacesPage";
import { usePlugins } from "./pluginsStore";

const { plugins, marketplaces } = examplePlugins();

const meta = {
  title: "Plugins/MarketplacesPage",
  component: MarketplacesPage,
  args: { places: [{ where: { cli: "claude", projectId: PROJECT_ID }, marketplaces, plugins }] },
  decorators: [inPane(640, 760)],
  parameters: {
    docs: { story: { height: "680px" } },
    ...withFixtures({ projects: exampleProjects(), ipc: pluginsIpc() }),
  },
} satisfies Meta<typeof MarketplacesPage>;

export default meta;
type Story = StoryObj<typeof meta>;

const state = (patch: Partial<ReturnType<typeof usePlugins.getState>>) =>
  withFixtures({ projects: exampleProjects(), ipc: pluginsIpc(), apply: () => usePlugins.setState(patch) });

/** The sources, each with how many plugins came from it. */
export const List: Story = {};

/** None yet. */
export const Empty: Story = { args: { places: [{ where: { cli: "claude", projectId: PROJECT_ID }, marketplaces: [], plugins: [] }] } };

/** A source typed: Add is live. */
export const Typed: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.type(await within(canvasElement).findByRole("textbox"), "example/more-plugins");
  },
};

/** Adding one. */
export const Adding: Story = { parameters: state({ busy: { claude: { do: "addMarketplace", source: "example/more-plugins" } } }) };

/** Updating one. */
export const Updating: Story = { parameters: state({ busy: { claude: { do: "updateMarketplace", name: "example-plugins" } } }) };

/** An add that failed. */
export const AddFailed: Story = {
  parameters: state({ problem: { claude: { action: { do: "addMarketplace", source: "example/nope" }, result: { status: "failed", reason: "notFound", message: "No marketplace at example/nope." } } } }),
};
