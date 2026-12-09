// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { TooltipProvider } from "@/components/ui/tooltip";
import { GreyedItem } from "./GreyedItem";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

const show = (...rows: React.ReactNode[]) =>
  act(async () =>
    root.render(
      <TooltipProvider delayDuration={0}>
        <DropdownMenu open>
          <DropdownMenuTrigger>open</DropdownMenuTrigger>
          <DropdownMenuContent>{rows}</DropdownMenuContent>
        </DropdownMenu>
      </TooltipProvider>,
    ),
  );
const row = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent === text)!;
const hintOf = async (target: HTMLElement) => {
  await act(async () => target.parentElement!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" })));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 450)));
  return document.querySelector('[role="tooltip"]')?.textContent ?? "";
};

it("greys a row that says why by its ink, never by opacity, and does not run it", async () => {
  const run = vi.fn();
  await show(<GreyedItem why="Already first" onSelect={run}>Move up</GreyedItem>);
  const up = row("Move up");
  expect(up.getAttribute("aria-disabled")).toBe("true");
  expect(up.className).toContain("text-dp-text-3");
  expect(up.className).toContain("data-disabled:opacity-100");
  await act(async () => up.click());
  expect(run).not.toHaveBeenCalled();
});

it("says its reason in the app's hint, on the wrapper that takes the pointer a disabled row does not", async () => {
  await show(<GreyedItem why="Already first">Move up</GreyedItem>);
  expect(row("Move up").parentElement?.tagName).toBe("SPAN");
  expect(await hintOf(row("Move up"))).toBe("Already first");
});

it("is a row as any other without a reason: live, no wrapper, no hint", async () => {
  const run = vi.fn();
  await show(<GreyedItem why={null} onSelect={run}>Move down</GreyedItem>);
  const down = row("Move down");
  expect(down.hasAttribute("data-disabled")).toBe(false);
  expect(down.parentElement?.tagName).not.toBe("SPAN");
  await act(async () => down.click());
  expect(run).toHaveBeenCalledOnce();
});
