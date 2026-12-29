import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT } from "@sb/fixtures";
import { Bell, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PanelHead } from "./PanelHead";
import { PanelTabs, PanelTabsList, PanelTabsTrigger } from "./PanelTabs";

const close = { label: "Close", onClick: () => {} };

const meta = {
  title: "Primitives/PanelHead",
  component: PanelHead,
  args: { close, icon: Bell, title: "Notifications" },
  // A panel's width, on its own surface.
  render: (args) => (
    <div className="w-84 overflow-hidden rounded-xl border border-dp-line bg-dp-surface text-dp-text">
      <PanelHead {...args} />
    </div>
  ),
} satisfies Meta<typeof PanelHead>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A mark, a title, the close. */
export const Plain: Story = {};

/** With the panel's own actions before the close. */
export const WithActions: Story = {
  args: {
    actions: (
      <Button type="button" variant="ghost" size="xs">
        Clear
      </Button>
    ),
  },
};

/** A name far too long is cut; the close keeps its place. */
export const LongName: Story = { args: { icon: Pencil, title: `Edit ${LONG_TEXT}`, cut: true } };

/** Named by its two tabs, underlined on the head's hairline. */
export const Tabs: Story = {
  render: () => (
    <div className="w-84 overflow-hidden rounded-xl border border-dp-line bg-dp-surface text-dp-text">
      <PanelTabs defaultValue="here">
        <PanelHead close={close}>
          <PanelTabsList bar={40} aria-label="Show agents of">
            <PanelTabsTrigger value="here">Here</PanelTabsTrigger>
            <PanelTabsTrigger value="elsewhere">Elsewhere</PanelTabsTrigger>
          </PanelTabsList>
        </PanelHead>
      </PanelTabs>
    </div>
  ),
};
