import type { Meta, StoryObj } from "@storybook/react-vite";
import { Copy, FolderOpen, Pencil, Play, Trash2 } from "lucide-react";
import { useState } from "react";
import { LONG_TEXT, PROJECT_NAMES } from "@sb/fixtures";
import { Button } from "./button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./dropdown-menu";

const meta = {
  title: "Primitives/DropdownMenu",
  component: DropdownMenu,
  parameters: { docs: { story: { height: "440px" } } },
} satisfies Meta<typeof DropdownMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

const trigger = (
  <DropdownMenuTrigger asChild>
    <Button variant="outline">Hulk</Button>
  </DropdownMenuTrigger>
);

/** Shut: only its trigger. */
export const Closed: Story = {
  render: () => (
    <DropdownMenu>
      {trigger}
      <DropdownMenuContent>
        <DropdownMenuItem>Rename</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
};

/** Open: a label, items with icons and shortcuts, a separator and the destructive one last. */
export const Open: Story = {
  render: () => (
    <DropdownMenu defaultOpen modal={false}>
      {trigger}
      <DropdownMenuContent>
        <DropdownMenuLabel>Terminal</DropdownMenuLabel>
        <DropdownMenuGroup>
          <DropdownMenuItem>
            <Play />
            Resume
            <DropdownMenuShortcut>Ctrl+R</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem>
            <Pencil />
            Rename
            <DropdownMenuShortcut>F2</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem>
            <Copy />
            Copy link
          </DropdownMenuItem>
          <DropdownMenuItem disabled>
            <FolderOpen />
            Open folder
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive">
          <Trash2 />
          Close terminal
          <DropdownMenuShortcut>Ctrl+W</DropdownMenuShortcut>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
};

/** Items that stay on or off (check at the right), and `inset` items that line up with them. */
export const Checkboxes: Story = {
  render: function Checks() {
    const [shown, setShown] = useState({ minimap: true, rail: false });
    return (
      <DropdownMenu defaultOpen modal={false}>
        {trigger}
        <DropdownMenuContent>
          <DropdownMenuLabel inset>Show</DropdownMenuLabel>
          <DropdownMenuCheckboxItem inset checked={shown.minimap} onCheckedChange={(minimap) => setShown((s) => ({ ...s, minimap }))}>
            Minimap
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem inset checked={shown.rail} onCheckedChange={(rail) => setShown((s) => ({ ...s, rail }))}>
            Activity rail
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem inset disabled checked>
            Terminals
          </DropdownMenuCheckboxItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem inset>Reset the view</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  },
};

/** One of a few. */
export const Radios: Story = {
  render: function Sorts() {
    const [sort, setSort] = useState("name");
    return (
      <DropdownMenu defaultOpen modal={false}>
        {trigger}
        <DropdownMenuContent>
          <DropdownMenuLabel>Sort by</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={sort} onValueChange={setSort}>
            <DropdownMenuRadioItem value="name">Name</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="state">State</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="time">Time</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  },
};

/** A submenu beside its item, held open (`open`): a `defaultOpen` one shuts as the menu takes the keyboard. */
export const Submenu: Story = {
  render: () => (
    <DropdownMenu defaultOpen modal={false}>
      {trigger}
      <DropdownMenuContent>
        <DropdownMenuItem>Rename</DropdownMenuItem>
        <DropdownMenuSub open>
          <DropdownMenuSubTrigger>Move to project</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {PROJECT_NAMES.map((name) => (
              <DropdownMenuItem key={name}>{name}</DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem>Duplicate</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
};

/** A label too long for the window wraps, inside the collision padding. */
export const LongText: Story = {
  render: () => (
    <DropdownMenu defaultOpen modal={false}>
      {trigger}
      <DropdownMenuContent className="max-w-80">
        <DropdownMenuItem>{LONG_TEXT}</DropdownMenuItem>
        <DropdownMenuItem>Rename</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
};

/** More items than the window holds: the menu stays inside it and scrolls. */
export const Tall: Story = {
  render: () => (
    <DropdownMenu defaultOpen modal={false}>
      {trigger}
      <DropdownMenuContent>
        {Array.from({ length: 30 }, (_, i) => (
          <DropdownMenuItem key={i}>Workspace {i + 1}</DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  ),
};
