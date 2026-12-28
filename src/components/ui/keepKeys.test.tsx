// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "./dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { Select, SelectContent, SelectItem, SelectTrigger } from "./select";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Which of `keys`, pressed on the element `at` finds in what `drawn` opens, reach the document, where the canvas listens. */
async function reaching(drawn: ReactNode, at: string, keys: KeyboardEventInit[]) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(drawn));
  const target = document.querySelector<HTMLElement>(at)!;
  const heard = vi.fn();
  document.addEventListener("keydown", heard);
  for (const key of keys) await act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...key })));
  document.removeEventListener("keydown", heard);
  await act(async () => root.unmount());
  host.remove();
  return heard.mock.calls.map(([event]) => (event as KeyboardEvent).key);
}

const MENU = (
  <DropdownMenu open>
    <DropdownMenuTrigger>⋯</DropdownMenuTrigger>
    <DropdownMenuContent>
      <DropdownMenuItem>One</DropdownMenuItem>
      <DropdownMenuSub open>
        <DropdownMenuSubTrigger>More</DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          <DropdownMenuItem data-deep>Two</DropdownMenuItem>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </DropdownMenuContent>
  </DropdownMenu>
);
const POPOVER = (
  <Popover open>
    <PopoverTrigger>Open</PopoverTrigger>
    <PopoverContent>
      <input />
    </PopoverContent>
  </Popover>
);
const SELECT = (
  <Select open value="a">
    <SelectTrigger>A</SelectTrigger>
    <SelectContent>
      <SelectItem value="a">A</SelectItem>
    </SelectContent>
  </Select>
);
const KEPT = [{ key: "Backspace" }, { key: "Delete" }, { key: "Delete", ctrlKey: true }, { key: "v" }];

it.each([
  ["a menu", MENU, "[role=menuitem]"],
  ["its submenu", MENU, "[data-deep]"],
  ["a popover", POPOVER, "input"],
  ["a select's list", SELECT, "[role=option]"],
])("keeps the keys of %s from the canvas, and lets a shortcut go on", async (_, drawn, at) => {
  expect(await reaching(drawn, at, [...KEPT, { key: "p", ctrlKey: true }])).toEqual(["p"]);
});
