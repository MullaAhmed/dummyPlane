import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { PROJECT_ID, examplePresets, preset, withFixtures } from "@sb/fixtures";
import { MISSING_ITEMS, inCard } from "@sb/fixtures/settings";
import { CarriedServers } from "./CarriedServers";
import type { AgentPreset, PresetMissing } from "./types";

const SERVERS = preset("s1", "Release helper", {
  carriedMcpServers: [
    { name: "browser", command: "npx", args: ["@example/browser-mcp@latest", "--headless"], env: { BROWSER_HOME: "{tmp}/browser" } },
    { name: "site-status", command: "site-status-mcp", args: [], env: {} },
  ],
});

const meta = {
  title: "Presets/CarriedServers",
  component: CarriedServers,
  args: { projectId: PROJECT_ID, preset: SERVERS, missing: [] as PresetMissing[] },
  decorators: [inCard(640)],
  parameters: {
    docs: { story: { height: "560px" } },
    ...withFixtures({ presets: { ...examplePresets(), presets: [SERVERS] } }),
  },
} satisfies Meta<typeof CarriedServers>;

export default meta;
type Story = StoryObj<typeof meta>;

const only = (p: AgentPreset) => withFixtures({ presets: { presets: [p], defaultId: null, subagentDefaultId: null } });

/** None: one quiet line and the way to add one. */
export const None: Story = { args: { preset: preset("n1", "New preset") }, parameters: only(preset("n1", "New preset")) };

/** Two servers, each ready. */
export const Servers: Story = {};

/** A command that is not on the PATH. */
export const CommandMissing: Story = {
  args: {
    preset: preset("s2", "Release helper", { carriedMcpServers: [{ name: "browser", command: "browser-mcp", args: ["--headless"], env: {} }] }),
    missing: [...MISSING_ITEMS],
  },
  parameters: only(preset("s2", "Release helper", { carriedMcpServers: [{ name: "browser", command: "browser-mcp", args: ["--headless"], env: {} }] })),
};

/** A new server's form. */
export const AddForm: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("button", { name: "Add an MCP server" }));
  },
};

/** A reserved name is refused, under the form. */
export const Refused: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "Add an MCP server" }));
    await userEvent.type(await canvas.findByRole("textbox", { name: "Name" }), "dummyplane");
    await userEvent.type(canvas.getByRole("textbox", { name: "Command" }), "npx{Enter}");
  },
};
