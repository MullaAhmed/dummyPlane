import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures, type AgentSeed } from "@sb/fixtures";
import { nodeRecord, payloadOf, seedRecords } from "@sb/fixtures/nodes";
import { agentsStore } from "@/agents/agentsStore";
import { TerminalOptionsDialog } from "./TerminalOptionsDialog";

const seed = (id: string, patch: Partial<AgentSeed> = {}): AgentSeed => ({ id, name: "Hulk", state: "ready", ...patch });
const shells = () => agentsStore.setState({ shells: ["default", "powershell", "pwsh", "cmd", "gitbash"], loaded: true });
const open = (s: AgentSeed) => withFixtures({ agents: [s], apply: shells });

const meta = {
  title: "Nodes/Terminal/TerminalOptionsDialog",
  component: TerminalOptionsDialog,
  args: { nodeId: "od-claude", payload: payloadOf(seed("od-claude")), onClose: () => {} },
  parameters: { ...open(seed("od-claude")), docs: { story: { height: "520px" } } },
} satisfies Meta<typeof TerminalOptionsDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Folder, shell and title of a terminal. */
export const Claude: Story = {};
/** A Custom terminal also sets its command. */
export const Custom: Story = {
  args: { nodeId: "od-custom", payload: payloadOf(seed("od-custom", { agent: "custom", name: "Sif", payload: { command: "npm run dev" } })) },
  parameters: open(seed("od-custom", { agent: "custom", name: "Sif", payload: { command: "npm run dev" } })),
};
/** A mission's agent keeps its worktree: the folder is shown, with why it cannot change. */
export const FolderLocked: Story = {
  args: { nodeId: "od-locked", payload: payloadOf(seed("od-locked", { name: "Thor" })) },
  parameters: withFixtures({
    agents: [seed("od-locked", { name: "Thor" })],
    apply: () => {
      shells();
      seedRecords({
        "f-1": nodeRecord("fleet", {
          name: "Atlas",
          mission: { state: "en_cours", maxAgents: 2, members: [{ nodeId: "od-locked", name: "Thor", task: "Sign-in endpoints", budgetMin: 30, linked: false, branch: "dummyplane/thor", worktree: "D:/Projects/example-project.worktrees/thor" }] },
        }),
      });
    },
  }),
};
