// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Bell } from "lucide-react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PanelHead } from "./PanelHead";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const draw = (head: React.ReactNode) => act(() => root.render(<TooltipProvider>{head}</TooltipProvider>));
const header = () => host.querySelector("header")!;

it("reads mark, title, what it is about, its actions, then the close", () => {
  const onClick = vi.fn();
  draw(
    <PanelHead icon={Bell} title="Notifications" actions={<button type="button">Clear</button>} close={{ label: "Close", onClick, "data-close": true }}>
      <em>2 new</em>
    </PanelHead>,
  );
  const [mark, title, about, end] = [...header().children];
  expect(mark.tagName.toLowerCase()).toBe("svg");
  expect(mark.getAttribute("aria-hidden")).toBe("true");
  expect([title.tagName, title.textContent, about.textContent]).toEqual(["SPAN", "Notifications", "2 new"]);
  const buttons = [...end.querySelectorAll("button")];
  expect(buttons.map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Clear", "Close"]);
  const close = header().querySelector<HTMLElement>("[data-close]")!;
  expect(close).toBe(buttons[1]);
  act(() => close.click());
  expect(onClick).toHaveBeenCalledTimes(1);
});

it("cuts a long name, and may be a heading", () => {
  draw(<PanelHead title="Edit Batman" titleAs="h3" cut close={{ label: "Close" }} />);
  const title = header().querySelector("h3")!;
  expect(title.className.split(" ")).toEqual(expect.arrayContaining(["truncate", "min-w-0"]));
  expect(title.className).not.toContain("shrink-0");
});

it("is named by its tabs where it has no title: they stand first", () => {
  draw(
    <PanelHead close={{ label: "Close" }}>
      <div role="tablist" />
    </PanelHead>,
  );
  expect(header().firstElementChild!.getAttribute("role")).toBe("tablist");
});
