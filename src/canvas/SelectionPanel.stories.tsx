import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, exampleProjects, withFixtures } from "@sb/fixtures";
import { claudeAnswers, drawn } from "@sb/fixtures/canvasPanel";
import { canvasStore } from "./canvasStore";
import { editPanelStore } from "./editPanel";
import { SelectionPanel } from "./SelectionPanel";

const drawing = (...elements: ReturnType<typeof drawn>[]) => withFixtures({ apply: () => canvasStore.setState({ drawnSelection: elements }) });

const editing = withFixtures({
  agents: EXAMPLE_AGENTS,
  projects: exampleProjects(),
  ipc: claudeAnswers(),
  apply: () => {
    canvasStore.setState((s) => ({ view: { ...s.view, selectedIds: ["t-hulk"] } }));
    editPanelStore.setState({ openFor: "t-hulk" });
  },
});

const meta = {
  title: "Canvas/SelectionPanel",
  component: SelectionPanel,
  render: () => (
    <div className="relative h-[760px] w-full">
      <SelectionPanel />
    </div>
  ),
  parameters: { pad: 0, docs: { story: { height: "760px" } }, ...drawing(drawn("rectangle")) },
} satisfies Meta<typeof SelectionPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A drawn shape: stroke, background, Duplicate and Delete. */
export const Shape: Story = {};
/** A line: its sloppiness too. */
export const Line: Story = { parameters: drawing(drawn("line", { roughness: 0 })) };
/** An arrow: and its type. */
export const Arrow: Story = { parameters: drawing(drawn("arrow", { strokeColor: "#e03131", roughness: 2 })) };
/** A terminal's edit panel, opened from its header's Edit. */
export const Terminal: Story = { parameters: editing };
/** Nothing selected: nothing drawn. */
export const Nothing: Story = { parameters: drawing() };
