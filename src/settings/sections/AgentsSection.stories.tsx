import type { Meta, StoryObj } from "@storybook/react-vite";
import { geminiExtensionStore } from "@/agents/geminiExtension";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { subagentSettingsStore } from "@/app/subagentSettings";
import { exampleProjects, withFixtures } from "@sb/fixtures";
import { inForm } from "@sb/fixtures/settings";
import { AgentsSection } from "./AgentsSection";

const meta = {
  title: "Settings/Agents",
  component: AgentsSection,
  decorators: [inForm],
  parameters: { docs: { story: { height: "760px" } }, ...withFixtures({ projects: exampleProjects() }) },
} satisfies Meta<typeof AgentsSection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A project open: the launch, sub-agents and the model router. */
export const Default: Story = {};

/** No project open: the routing instructions say so and their button rests. */
export const NoProject: Story = { parameters: withFixtures({ projects: exampleProjects(), open: null }) };

/** Gemini's extension linked. */
export const GeminiLinked: Story = {
  parameters: withFixtures({ projects: exampleProjects(), ipc: { gemini_extension_linked: true }, apply: () => geminiExtensionStore.setState({ linked: true }) }),
};

/** Sub-agents as terminals off, a low cap, the router off, the priority change waiting for the next start. */
export const Changed: Story = {
  parameters: withFixtures({
    projects: exampleProjects(),
    apply: () => {
      subagentSettingsStore.setState({ terminals: false, maxSpawned: 2, stopFinished: false, stopIdle: false, lowPriorityLive: false });
      modelRouterStore.setState({ on: false });
    },
  }),
};
