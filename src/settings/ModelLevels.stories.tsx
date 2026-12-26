import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { exampleProjects, withFixtures } from "@sb/fixtures";
import { inCard } from "@sb/fixtures/settings";
import { LadderRows, ModelLevels } from "./ModelLevels";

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

/** A level handed to another tool's model and one on a chosen Claude model. */
export const Overrides: Story = {
  parameters: base(() =>
    modelRouterStore.setState({
      levels: { claude: { faible: { agent: "claude", model: "claude-sonnet-5-6" }, extreme: { agent: "codex", model: "gpt-6-sol" } } },
    }),
  ),
};

/** The router off: the ladder still holds, and says so. */
export const RouterOff: Story = { parameters: base(() => modelRouterStore.setState({ on: false })) };

/** A tool's own ladder, as Agents › Advanced shows it: a typed model its command line refuses is not kept, and said. */
export const OwnLadderRefused: Story = {
  parameters: base(() => modelRouterStore.setState({ levels: { gemini: { faible: { agent: "gemini" } } } })),
  render: () => <LadderRows cli="gemini" />,
  play: async ({ canvasElement }) => {
    const [field] = await within(canvasElement).findAllByRole("textbox");
    await userEvent.type(field, "not a model{Enter}");
  },
};
