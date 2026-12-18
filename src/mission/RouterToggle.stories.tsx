import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within, screen } from "storybook/test";
import { withFixtures } from "@sb/fixtures";
import { FLEET_ID, planned, seedFleet } from "@sb/fixtures/canvas";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { routerInertText, FootRouterToggle, RouterFollowItem } from "./RouterToggle";

const fleet = (router?: boolean) => withFixtures({ apply: () => seedFleet(planned({ ...(router === undefined ? {} : { router }) })) });

const meta = {
  title: "Fleet/RouterToggle",
  component: FootRouterToggle,
  args: { nodeId: FLEET_ID },
  render: (args) => (
    <div className="w-max">
      <FootRouterToggle {...args} />
    </div>
  ),
  parameters: fleet(),
} satisfies Meta<typeof FootRouterToggle>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Off: as quiet as Link. */
export const Off: Story = {};
/** On: the accent's tint. */
export const On: Story = { parameters: fleet(true) };
/** Nothing to route (a Manager): greyed, its hint says why. */
export const Inert: Story = { render: (args) => <FootRouterToggle {...args} inert={routerInertText({ agent: "claude", role: "manager" }) ?? "Nothing to route."} /> };
/** "Follow Settings" in the ⋯ menu, while the terminal's own switch is set. */
export const FollowInMenu: Story = {
  parameters: fleet(true),
  render: () => (
    <div className="h-40 w-max">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">
            ⋯
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Rename</DropdownMenuItem>
          <RouterFollowItem nodeId={FLEET_ID} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  ),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button"));
    await screen.findByRole("menu");
  },
};
