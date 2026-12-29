import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { userEvent } from "storybook/test";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { PanelTabs, PanelTabsContent, PanelTabsList, PanelTabsTrigger, PanelToggleItem } from "./PanelTabs";

const VIEWS = ["Changes", "History", "Branches"];
const BAR_HEIGHT = { 36: "h-9", 40: "h-10", 44: "h-11" } as const;

/** A panel with its bar of views, the chosen one kept here. */
function Panel({ look, views = VIEWS, disabled, toggle }: { look?: "soft" | "line"; views?: string[]; disabled?: string; toggle?: boolean }) {
  const [view, setView] = useState(views[0]);
  const [width, setWidth] = useState("fit");
  return (
    <div className="flex h-56 w-96 flex-col rounded-lg border border-dp-line bg-dp-surface">
      <PanelTabs value={view} onValueChange={setView} className="min-h-0 flex-1">
        <div className={look === "line" ? "px-3" : "flex items-center justify-between gap-2 p-2"}>
          <PanelTabsList look={look}>
            {views.map((name) => (
              <PanelTabsTrigger key={name} value={name} disabled={name === disabled}>
                {name}
              </PanelTabsTrigger>
            ))}
          </PanelTabsList>
          {toggle && (
            <ToggleGroup type="single" value={width} onValueChange={(next) => next && setWidth(next)} spacing={0.5} aria-label="Width">
              <PanelToggleItem value="fit">Fit</PanelToggleItem>
              <PanelToggleItem value="wide">Wide</PanelToggleItem>
            </ToggleGroup>
          )}
        </div>
        {views.map((name) => (
          <PanelTabsContent key={name} value={name} className="p-3 text-(length:--text-ui) text-dp-text-2">
            The page of {name}.
          </PanelTabsContent>
        ))}
      </PanelTabs>
    </div>
  );
}

const meta = {
  title: "Primitives/PanelTabs",
  component: PanelTabs,
} satisfies Meta<typeof PanelTabs>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The soft look: small tabs, the chosen one in the accent's tint and border. */
export const Soft: Story = { render: () => <Panel /> };

/** The line look: labels on a hairline, the chosen one underlined. */
export const Line: Story = { render: () => <Panel look="line" /> };

/** A choice beside the tabs (`PanelToggleItem`). */
export const WithToggle: Story = { render: () => <Panel toggle /> };

/** A view out of reach. */
export const Disabled: Story = { render: () => <Panel disabled="Branches" /> };

/** The line look with a view out of reach. */
export const LineDisabled: Story = { render: () => <Panel look="line" disabled="History" /> };

/** In a bar that draws its own hairline (`bar`, by its height): the underline drops onto the bar's rule. */
export const InBar: Story = {
  render: () => (
    <div className="flex w-96 flex-col gap-4">
      {([36, 40, 44] as const).map((bar) => (
        <PanelTabs key={bar} defaultValue="Changes" className="rounded-lg border border-dp-line bg-dp-surface">
          <div className={cn("flex items-center border-b border-dp-line px-3", BAR_HEIGHT[bar])}>
            <PanelTabsList bar={bar} aria-label={`A bar of ${bar}`}>
              {VIEWS.map((name) => (
                <PanelTabsTrigger key={name} value={name}>
                  {name}
                </PanelTabsTrigger>
              ))}
            </PanelTabsList>
          </div>
        </PanelTabs>
      ))}
    </div>
  ),
};

/** The keyboard on the bar: the focus ring, on the keyboard only. */
export const KeyboardFocus: Story = {
  render: () => <Panel />,
  play: async () => {
    await userEvent.tab();
  },
};
