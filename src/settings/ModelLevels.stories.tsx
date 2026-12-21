import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { exampleProjects, withFixtures } from "@sb/fixtures";
import { inCard } from "@sb/fixtures/settings";
import { ModelLevels } from "./ModelLevels";

const CODEX_MODELS = [
  { id: "gpt-6-sol", label: "GPT-6-Sol", efforts: ["low", "medium", "high"] },
  { id: "gpt-6-terra", label: "GPT-6-Terra", efforts: ["low", "medium", "high"] },
];

const base = (apply?: () => void) => withFixtures({ projects: exampleProjects(), ipc: { agent_models: CODEX_MODELS }, apply });

const meta = {
  title: "Settings/ModelLevels",
  component: ModelLevels,
  decorators: [inCard(560)],
  parameters: base(),
} satisfies Meta<typeof ModelLevels>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Claude's ladder, each level on its default. */
export const Defaults: Story = {};

/** A level handed to another agent ("Codex · GPT-6-Sol") and one on a chosen Claude model. */
export const Overrides: Story = {
  parameters: base(() =>
    modelRouterStore.setState({
      levels: { claude: { faible: { agent: "claude", model: "claude-sonnet-5-5" }, extreme: { agent: "codex", model: "gpt-6-sol" } } },
    }),
  ),
};

/** The router off: the ladder still holds, and says so. */
export const RouterOff: Story = { parameters: base(() => modelRouterStore.setState({ on: false })) };

/** Codex's own ladder. */
export const CodexLadder: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("radio", { name: "Codex" }));
  },
};

/** A typed model its command line refuses: not kept, and said. */
export const TypedModelRefused: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("radio", { name: "Gemini" }));
    const [field] = await canvas.findAllByRole("textbox");
    await userEvent.type(field, "not a model{Enter}");
  },
};
