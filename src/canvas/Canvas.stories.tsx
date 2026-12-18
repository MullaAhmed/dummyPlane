import type { Meta, StoryObj } from "@storybook/react-vite";
import { exampleProjects, fails, withFixtures } from "@sb/fixtures";
import { Canvas } from "./Canvas";

const base = { isDeleted: false, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 1, version: 1, versionNonce: 1, boundElements: null, updated: 1, link: null, locked: false };
const box = (id: string, x: number, y: number, text: string, color: string) => [
  { ...base, id, type: "rectangle", x, y, width: 220, height: 90, backgroundColor: color, roundness: { type: 3 } },
  { ...base, id: `${id}-t`, type: "text", x: x + 40, y: y + 32, width: 140, height: 25, text, originalText: text, fontSize: 20, fontFamily: 5, textAlign: "center", verticalAlign: "middle", containerId: null, lineHeight: 1.25, autoResize: true },
];
const SKETCH = [
  ...box("a", 80, 200, "Sign-in page", "#a5d8ff"),
  ...box("b", 420, 200, "Session API", "#b2f2bb"),
  { ...base, id: "arrow", type: "arrow", x: 305, y: 245, width: 110, height: 0, points: [[0, 0], [110, 0]], startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: "arrow", elbowed: false },
];

const scene = (elements: unknown[]) => ({
  elementsJson: JSON.stringify(elements),
  appStateJson: JSON.stringify({ scrollX: 0, scrollY: 0, zoom: { value: 1 } }),
  files: [],
  nodes: [],
});

const meta = {
  title: "Canvas/Canvas",
  component: Canvas,
  args: { workspaceId: "sb-sketch" },
  // A workspace of its own for each story: a scene is read once a session and kept.
  render: (args) => (
    <div className="relative h-[560px] w-full">
      <Canvas key={args.workspaceId} workspaceId={args.workspaceId} />
    </div>
  ),
  parameters: { pad: 0, ground: "none", docs: { story: { height: "560px", inline: false } }, ...withFixtures({ projects: exampleProjects(), ipc: { load_workspace: scene(SKETCH), save_scene: null } }) },
} satisfies Meta<typeof Canvas>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A sketch: two boxes and an arrow on the dotted canvas. */
export const Sketch: Story = {};
/** An empty canvas: its invitation. */
export const Empty: Story = { args: { workspaceId: "sb-empty" }, parameters: withFixtures({ projects: exampleProjects(), ipc: { load_workspace: scene([]), save_scene: null } }) };
/** The scene could not be read: why, and Try again. */
export const Failed: Story = { args: { workspaceId: "sb-failed" }, parameters: withFixtures({ projects: exampleProjects(), ipc: { load_workspace: fails("io", "The database could not be read.") } }) };
