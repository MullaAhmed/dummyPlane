import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ReactNode } from "react";
import { fn } from "storybook/test";
import { EXAMPLE_GROUPS, exampleProjects, withFixtures } from "@sb/fixtures";
import { press, type } from "@sb/fixtures/agentsArea";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { NamesMenu, NamesRadios, OutsideNamesMenu } from "./NamesMenu";
import type { PantheonId } from "./names";

/** These only stand inside a menu. */
function InMenu({ children }: { children: ReactNode }) {
  return (
    <DropdownMenu open modal={false}>
      <DropdownMenuTrigger asChild>
        <span className="block size-px" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The pick is kept, as the group would keep it. */
function Kept({ current, children }: { current: PantheonId; children: (current: PantheonId, pick: (id: PantheonId) => void) => ReactNode }) {
  const [picked, setPicked] = useState(current);
  return <InMenu>{children(picked, setPicked)}</InMenu>;
}

const meta = {
  title: "Agents/NamesMenu",
  component: NamesMenu,
  args: { current: "marvel", onPick: fn() },
  decorators: [
    (Story) => (
      <div className="h-[480px]">
        <Story />
      </div>
    ),
  ],
  render: (args) => (
    <Kept current={args.current as PantheonId}>{(current, pick) => <NamesMenu current={current} onPick={pick} />}</Kept>
  ),
  parameters: { docs: { story: { height: "480px", autoplay: true } } },
} satisfies Meta<typeof NamesMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

/** "Names" of the group menu, the set in force said beside it. */
export const Row: Story = {};

/** Its submenu: the pantheons, the one in force checked. */
export const Open: Story = {
  play: async () => type('[role="menuitem"][aria-haspopup="menu"]', "{ArrowRight}"),
};

/** `NamesRadios` alone, as the two menus share it. */
export const Radios: Story = {
  render: () => <Kept current="marvel">{(current, pick) => <NamesRadios current={current} onPick={pick} />}</Kept>,
};

/** `OutsideNamesMenu`: the ⋯ of the "No group" header, open. It shows on hover or with the keyboard. */
export const OutsideGroups: Story = {
  render: () => (
    <div className="group/section flex w-60 justify-end">
      <OutsideNamesMenu />
    </div>
  ),
  parameters: withFixtures({ projects: exampleProjects(), groups: EXAMPLE_GROUPS }),
  play: async () => press('[aria-haspopup="menu"]'),
};
