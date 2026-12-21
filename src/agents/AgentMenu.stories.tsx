import type { Meta, StoryObj } from "@storybook/react-vite";
import { Plus } from "lucide-react";
import { EXAMPLE_WORKSPACES, exampleProjects, fails, LONG_TEXT, PROJECT_ID, withFixtures, type Fixtures } from "@sb/fixtures";
import { AskUi, fleetTypeSettings, found, machine, press } from "@sb/fixtures/agentsArea";
import { Button } from "@/components/ui/button";
import type { UiRequest } from "@/commands/uiRequests";
import { launchFolderKey } from "./launchFolder";
import { AgentMenu } from "./AgentMenu";

type Asked = Extract<UiRequest, { kind: "agentMenu" }>;

/** The ＋ button and the menu it opened, asked for as the palette asks. */
function Opened({ view = "agents", at }: { view?: Asked["view"]; at?: Asked["at"] }) {
  return (
    <div className="h-[760px]">
      <AgentMenu
        answersRequests
        trigger={(open) => (
          <Button variant="outline" size="icon" aria-label="Add to canvas" aria-expanded={open}>
            <Plus />
          </Button>
        )}
      />
      <AskUi request={{ kind: "agentMenu", view, at }} />
    </div>
  );
}

const world = (more: Fixtures = {}, missing: Parameters<typeof machine>[0] = []) => {
  const base = machine(missing);
  return withFixtures({
    projects: exampleProjects(),
    ...more,
    ipc: { ...base.ipc, ...more.ipc },
    apply: async () => {
      base.apply();
      await more.apply?.();
    },
  });
};

const meta = {
  title: "Agents/AgentMenu",
  component: AgentMenu,
  args: { trigger: () => <Button aria-label="Add to canvas" /> },
  render: () => <Opened />,
  parameters: { docs: { story: { height: "760px", autoplay: true } }, ...world() },
} satisfies Meta<typeof AgentMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Every CLI found: the launch folder, the agents, the Shell, the Fleet, the board and the file, then the foot. */
export const Default: Story = {};

/** Three CLIs not on this PC: they are behind "Install another agent…", out of the list of what launches. */
export const SomeMissing: Story = { parameters: world({}, ["codex", "qwen", "opencode", "aider", "cursor"]) };

/** No CLI that runs a Fleet: the Fleet row is greyed and says what it needs. */
export const NoFleetCli: Story = { parameters: world({}, ["claude", "codex"]) };

/** A folder of the workspace's own, with the way back to the project's and the recent ones. */
export const CustomLaunchFolder: Story = {
  parameters: world({
    workspaces: [{ ...EXAMPLE_WORKSPACES[0], folder: "D:/Projects/example-project/web" }],
    settings: { [launchFolderKey(PROJECT_ID)]: { recent: ["D:/Projects/example-project/api", "D:/Projects/example-project/docs", "D:/Projects/example-index"] } },
  }),
};

/** Asked for at a point (the radial menu): the foot says where it starts. */
export const PlacedWhereClicked: Story = { render: () => <Opened at={{ x: 0, y: 0 }} /> };

/** The repo has fleet types: the Fleet row has a chevron. */
export const WithFleetTypes: Story = { parameters: world({ settings: fleetTypeSettings() }) };

/** "Fleet" pressed: the fleet types, Generic first. */
export const FleetTypesView: Story = {
  parameters: world({ settings: fleetTypeSettings() }),
  play: async () => {
    // The chevron shows once the types are read.
    await found("[data-fleet-pick] svg.lucide-chevron-right");
    await press("[data-fleet-pick]");
  },
};

/** "Shell" pressed: the shells this machine has. */
export const ShellView: Story = { play: async () => press('[data-agent-pick="shell"]') };

/** The footer's Options: folder, shell and title of the next launches. */
export const LaunchOptionsView: Story = { play: async () => press("[data-launch-options]") };

/** "Launch a custom agent…": its command first. Launch is greyed until there is one. */
export const CustomView: Story = { render: () => <Opened view="options" /> };

/** "Launch Ollama…": the models installed, the field that pulls one, and suggestions. */
export const OllamaView: Story = {
  render: () => <Opened view="ollama" />,
  parameters: world({ ipc: { list_ollama_models: ["llama3.2:3b", "qwen2.5-coder:7b"] } }),
};

/** The Ollama server does not answer: the server's words, Try again, and Pull greyed. */
export const OllamaServerDownView: Story = {
  render: () => <Opened view="ollama" />,
  parameters: world({ ipc: { list_ollama_models: fails("io", `could not connect to 127.0.0.1:11434: ${LONG_TEXT}`) } }),
};

/** "Install another agent…": the agents not on this PC. */
export const InstallListView: Story = {
  parameters: world({}, ["codex", "gemini", "qwen", "cursor", "grok", "opencode", "aider"]),
  play: async () => press("[data-install-list]"),
};

/** An Install prompt asked for by name: the whole command, read before it runs. */
export const InstallPromptView: Story = {
  render: () => <Opened view={{ install: "gemini" }} />,
  parameters: world({ ipc: { npm_available: true, refresh_path: null } }, ["gemini"]),
};
