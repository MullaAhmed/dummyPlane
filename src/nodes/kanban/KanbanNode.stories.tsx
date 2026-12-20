import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent } from "storybook/test";
import { LONG_TEXT, withFixtures, type AgentSeed } from "@sb/fixtures";
import { NodeBox, boardOf, card, exampleBoard, nodeRecord, seedRecords } from "@sb/fixtures/nodes";
import { canvasStore } from "@/canvas/canvasStore";
import type { KanbanPayload } from "@/nodes/types";
import { kanbanWidth } from "@/kanban/width";
import { KanbanNode } from "./KanbanNode";

const seedBoard = (board: KanbanPayload) => () => seedRecords({ "kb-1": nodeRecord("kanban", board) });

/** The agents the example board's cards name, carrying them. */
const carrying = (id: string, name: string, state: AgentSeed["state"], card: string): AgentSeed => ({ id, name, state, payload: { forCards: [{ board: "kb-1", card }] } });
const AGENTS: AgentSeed[] = [carrying("kb-hulk", "Hulk", "working", "c-redirect"), carrying("kb-thor", "Thor", "waiting", "c-mail")];

const board = (payload: KanbanPayload, agents: AgentSeed[] = AGENTS) => withFixtures({ agents, apply: seedBoard(payload) });

/** A node takes the width its columns need (the app fits it); the height is the user's. */
const at = (width: number, height = 480) => ({
  render: () => (
    <NodeBox width={width} height={height}>
      <KanbanNode nodeId="kb-1" />
    </NodeBox>
  ),
});

const meta = {
  title: "Nodes/Kanban/KanbanNode",
  component: KanbanNode,
  args: { nodeId: "kb-1" },
  ...at(kanbanWidth(4)),
  parameters: { ...board(exampleBoard()), docs: { story: { height: "540px" } } },
} satisfies Meta<typeof KanbanNode>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Four columns: priorities, due dates (late in red, near), a GitHub issue, the agents on the cards and where they stand. */
export const Default: Story = {};
/** An agent's own board (open_board) carries its name. */
export const Titled: Story = { parameters: board(exampleBoard({ title: "Sign-in rework" })) };
/** A board linked to GitHub: its repository and Sync. */
export const GitHubLinked: Story = { parameters: board(exampleBoard({ github: { repo: "example/example-project" } })) };
/** No column yet. */
export const NoColumns: Story = { ...at(640, 360), parameters: board({ columns: [], cards: {} }, []) };
/** Columns with no card. */
export const EmptyColumns: Story = {
  ...at(kanbanWidth(3), 360),
  parameters: board(boardOf([{ id: "a", title: "To do", cards: [] }, { id: "b", title: "In progress", cards: [] }, { id: "c", title: "Done", cards: [] }]), []),
};
/** Long titles, notes and column names; a column that scrolls. */
export const LongText: Story = {
  ...at(kanbanWidth(2)),
  parameters: board(
    boardOf([
      { id: "a", title: LONG_TEXT, cards: [card("l1", LONG_TEXT, { notes: LONG_TEXT, priority: "high" }), card("l2", "antidisestablishmentarianism-antidisestablishmentarianism", {})] },
      { id: "b", title: "Many", cards: Array.from({ length: 14 }, (_, i) => card(`m${i}`, `Card number ${i + 1}`)) },
    ]),
    [],
  ),
};
/** In a folded group or on a board dragged narrow, the columns scroll sideways. */
export const Narrow: Story = { ...at(420) };
/** The board menu open. */
export const BoardMenu: Story = {
  parameters: { docs: { story: { height: "540px" } } },
  play: async ({ canvasElement }) => {
    await userEvent.click(canvasElement.querySelector("[data-board-menu]") as HTMLElement);
  },
};
/** A card open in its dialog: title, notes, priority, due date, delete. */
export const CardDialog: Story = {
  parameters: { docs: { story: { height: "700px" } } },
  play: async ({ canvasElement }) => {
    // A press from the keyboard's side: the pointer is the canvas's to give a card (Excalidraw's active node).
    (canvasElement.querySelector('[data-card-id="c-redirect"] [data-card-open]') as HTMLElement).click();
  },
};
/** The new-card dialog, from a column's "New card". */
export const NewCard: Story = {
  parameters: { docs: { story: { height: "700px" } } },
  play: async ({ canvasElement }) => {
    await userEvent.click(canvasElement.querySelector("[data-new-card]") as HTMLElement);
  },
};
/** Selected on the canvas: Excalidraw draws the outline, the node's look is the same. */
export const Selected: Story = { parameters: { ...board(exampleBoard()) }, play: async () => canvasStore.setState((s) => ({ view: { ...s.view, selectedIds: ["kb-1"] } })) };
