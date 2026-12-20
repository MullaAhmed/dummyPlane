import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { placeView, sceneView } from "@sb/fixtures/redesign";
import { ProjectView } from "@/shell/ProjectView";

/** The whole project view with eight agents on its canvas, in two groups, at the zooms where a terminal stops being readable. */
const meta = {
  title: "Canvas/ZoomLevels",
  component: ProjectView,
  parameters: { ground: "none", ...withFixtures(sceneView()), docs: { story: { height: "900px", autoplay: true } } },
} satisfies Meta<typeof ProjectView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Half size: the terminals, read close by. */
export const Half: Story = { play: () => placeView() };

/** 35 %: every state of an agent, side by side. */
export const ThirtyFive: Story = { play: () => placeView({ scrollX: 180, scrollY: 320, zoom: 0.35 }) };

/** 18 %: the whole map. */
export const Eighteen: Story = { play: () => placeView({ scrollX: 1900, scrollY: 1400, zoom: 0.18 }) };
