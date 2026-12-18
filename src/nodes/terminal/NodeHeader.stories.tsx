import type { Meta, StoryObj } from "@storybook/react-vite";
import { Maximize2, Network, X } from "lucide-react";
import { userEvent, within } from "storybook/test";
import { LONG_TEXT } from "@sb/fixtures";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { HeaderButton, HeaderMenu, NodeHeader, NodeHeaderEnd, NodeTitle, WIDE_ONLY } from "./NodeHeader";

/** The header's parts, as a terminal's, a Fleet's or an output's header is built. */
function Header({ width = 640, title, line, tail }: { width?: number; title: string; line?: string; tail?: string }) {
  const name = <span className="min-w-0 truncate dp-chrome-name font-medium text-dp-text">{title}</span>;
  return (
    <div className="overflow-hidden rounded-t-xl border border-dp-line" style={{ width }}>
      <NodeHeader>
        <Network aria-hidden className="size-4 shrink-0 text-dp-accent" />
        {line ? <NodeTitle name={name} line={line} detail="Its whole task, as it was given." tail={tail} /> : name}
        <NodeHeaderEnd>
          <span className={`${WIDE_ONLY} dp-chrome-text text-dp-text-2`}>12 min</span>
          <HeaderButton label="Enlarge" onClick={() => {}}>
            <Maximize2 />
          </HeaderButton>
          <HeaderMenu label="More">
            <DropdownMenuItem>Rename</DropdownMenuItem>
            <DropdownMenuItem>Copy link</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive">Stop</DropdownMenuItem>
          </HeaderMenu>
          <HeaderButton label="Close" onClick={() => {}}>
            <X />
          </HeaderButton>
        </NodeHeaderEnd>
      </NodeHeader>
    </div>
  );
}

const meta = {
  title: "Nodes/Terminal/NodeHeader",
  component: NodeHeader,
  parameters: { docs: { story: { height: "120px" } } },
  render: () => <Header title="Hulk" />,
} satisfies Meta<typeof NodeHeader>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The name, then what sits at the end: quiet facts, icon buttons, "⋯". */
export const Default: Story = {};
/** A name and what it was asked (NodeTitle). */
export const WithTaskLine: Story = { render: () => <Header title="Thor" line="Add the sign-in endpoints" /> };
/** The line gives way, the tail stays whole. */
export const LineWithTail: Story = { render: () => <Header title="Outputs" line={LONG_TEXT} tail=" · Hulk" width={480} /> };
/** Under 28rem: what is WIDE_ONLY hides. */
export const Narrow: Story = { render: () => <Header title="Nehemia the thorough tester" line={LONG_TEXT} width={300} /> };
/** The "⋯" menu open. */
export const MenuOpen: Story = {
  parameters: { docs: { story: { height: "300px" } } },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "More" }));
  },
};
