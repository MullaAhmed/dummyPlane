import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, WORKSPACE_ID, withFixtures } from "@sb/fixtures";
import { found, nodeElement, seedFleet, seedScene, type } from "@sb/fixtures/agentsArea";
import { canvasStore } from "@/canvas/canvasStore";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { uiStore } from "@/store/ui";
import { LinkMode } from "./LinkMode";

/** A canvas with the group's agents, a Fleet, a board and a note, in the link mode started from `from`. */
const linking = (from: string) =>
  withFixtures({
    agents: EXAMPLE_AGENTS,
    groups: EXAMPLE_GROUPS,
    apply: () => {
      seedFleet("f-release", "Release crew");
      const board = { workspaceId: WORKSPACE_ID, kind: "kanban", payload: { columns: [], cards: { c1: {}, c2: {}, c3: {} } } } as unknown as NodeRecord;
      const note = { workspaceId: WORKSPACE_ID, kind: "note", payload: { text: "Keep the session cookie\nHttpOnly" } } as unknown as NodeRecord;
      nodesStore.setState((s) => ({ nodes: { ...s.nodes, "b-1": board, "n-1": note } }));
      canvasStore.setState((s) => ({ nodeIds: [...s.nodeIds, "b-1", "n-1"] }));
      seedScene(
        [
          ...EXAMPLE_AGENTS.map((a, i) => nodeElement(a.id, "terminal", 40 + (i % 4) * 760, 700 + Math.floor(i / 4) * 480)),
          nodeElement("f-release", "fleet", 3100, 0, 640, 600),
          nodeElement("b-1", "kanban", 40, 0, 640, 400),
          nodeElement("n-1", "note", 800, 0, 280, 200),
        ],
        { zoom: 0.3 },
      );
      uiStore.getState().setLinking(from);
    },
  });

const meta = {
  title: "Agents/LinkMode",
  component: LinkMode,
  render: () => (
    <div className="h-[640px]">
      <LinkMode />
    </div>
  ),
  parameters: { docs: { story: { height: "640px", autoplay: true } }, ...linking("t-hulk") },
} satisfies Meta<typeof LinkMode>;

export default meta;
type Story = StoryObj<typeof meta>;

/** From an agent: the Fleets, the other agents, the board, what can go with it. */
export const FromAgent: Story = {};

/** From a Fleet: groups, agents outside them, boards. */
export const FromFleet: Story = { parameters: linking("f-release") };

/** From a board's menu: agents and Fleets. */
export const FromBoard: Story = { parameters: linking("b-1") };

/** The keyboard on a target: its row ringed, its node outlined on the canvas. */
export const KeyboardOnTarget: Story = {
  play: async () => {
    await found('[role="listbox"]');
    await type('[role="listbox"]', "{ArrowDown}{ArrowDown}");
  },
};
