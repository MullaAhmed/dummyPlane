import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { PROJECT_ID, exampleProjects, fails, withFixtures } from "@sb/fixtures";
import { AVAILABLE_PLUGINS, EXAMPLE_MARKETPLACES, inPane, pluginsIpc } from "@sb/fixtures/settings";
import { FindPlugins, FoundPlugin, type Finding } from "./FindPlugins";
import { usePlugins } from "./pluginsStore";

const WHERE = { cli: "claude", projectId: PROJECT_ID } as const;

function Controlled(props: Parameters<typeof FindPlugins>[0]) {
  const [finding, setFinding] = useState<Finding>(props.finding);
  return <FindPlugins {...props} finding={finding} onFinding={setFinding} />;
}

const meta = {
  title: "Plugins/FindPlugins",
  component: FindPlugins,
  args: { where: WHERE, marketplaces: EXAMPLE_MARKETPLACES, finding: { query: "", marketplace: null }, onFinding: () => {}, onOpen: () => {}, onMarketplaces: () => {} },
  render: (args) => <Controlled {...args} />,
  decorators: [inPane(680, 760)],
  parameters: {
    docs: { story: { height: "720px" } },
    ...withFixtures({ projects: exampleProjects(), ipc: pluginsIpc() }),
  },
} satisfies Meta<typeof FindPlugins>;

export default meta;
type Story = StoryObj<typeof meta>;

/** What the marketplaces offer. */
export const Results: Story = {};

/** A search that finds nothing. */
export const NoMatch: Story = {
  parameters: withFixtures({ projects: exampleProjects(), ipc: pluginsIpc(undefined, []) }),
  play: async ({ canvasElement }) => {
    await userEvent.type(await within(canvasElement).findByRole("searchbox"), "zzzz");
  },
};

/** No marketplace to look in. */
export const NoMarketplace: Story = { args: { marketplaces: [] } };

/** Still searching. */
export const Searching: Story = {
  parameters: withFixtures({ projects: exampleProjects(), ipc: { ...pluginsIpc(), plugins_search: () => new Promise(() => {}) } }),
};

/** The search failed. */
export const SearchError: Story = {
  parameters: withFixtures({ projects: exampleProjects(), ipc: { ...pluginsIpc(), plugins_search: fails("io", "The marketplace could not be read.") } }),
};

/** A found plugin: what it is, where from, what it runs, before it is installed. */
export const Found: Story = { render: () => <FoundPlugin where={WHERE} plugin={AVAILABLE_PLUGINS[0]} onBack={() => {}} /> };

/** One that runs a command. */
export const FoundWithCommand: Story = { render: () => <FoundPlugin where={WHERE} plugin={AVAILABLE_PLUGINS[2]} onBack={() => {}} /> };

/** Installing. */
export const FoundInstalling: Story = {
  render: () => <FoundPlugin where={WHERE} plugin={AVAILABLE_PLUGINS[0]} onBack={() => {}} />,
  parameters: withFixtures({ projects: exampleProjects(), ipc: pluginsIpc(), apply: () => usePlugins.setState({ busy: { claude: { do: "install", id: AVAILABLE_PLUGINS[0].id, place: "everywhere" } } }) }),
};
