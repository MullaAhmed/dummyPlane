import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { exampleSnapshot } from "@sb/fixtures/canvasWidget";
import { WidgetApp } from "./WidgetApp";

const world = (state: unknown) => withFixtures({ ipc: { widget_state: state as object, widget_fit: null } });

/** The snapshot wears the toolbar's palette, as the main window's would: WidgetApp writes it back onto the page. */
function wornSnapshot() {
  const { palette, theme } = document.documentElement.dataset;
  return exampleSnapshot({ palette: palette ?? "expressive", scheme: theme === "light" ? "light" : "dark" });
}

const meta = {
  title: "Widget/WidgetApp",
  component: WidgetApp,
  render: () => (
    <div className="w-max overflow-hidden rounded-lg border border-dp-line">
      <WidgetApp />
    </div>
  ),
  parameters: { docs: { story: { height: "520px" } }, ...world(wornSnapshot) },
} satisfies Meta<typeof WidgetApp>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The widget's window: the last snapshot read at load. It also wears the snapshot's palette. */
export const Snapshot: Story = {};
/** No snapshot handed yet. */
export const Waiting: Story = { parameters: world(null) };
