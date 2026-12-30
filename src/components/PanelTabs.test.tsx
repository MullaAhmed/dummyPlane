// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { PanelTabs, PanelTabsContent, PanelTabsList, PanelTabsTrigger, PanelToggleItem } from "./PanelTabs";
import { ToggleGroup } from "./ui/toggle-group";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

async function mount(look: "soft" | "line", onValueChange = vi.fn()) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <PanelTabs value="one" onValueChange={onValueChange}>
        <PanelTabsList look={look}>
          <PanelTabsTrigger value="one">One</PanelTabsTrigger>
          <PanelTabsTrigger value="two">Two</PanelTabsTrigger>
        </PanelTabsList>
        <PanelTabsContent value="one">First</PanelTabsContent>
        <PanelTabsContent value="two">Second</PanelTabsContent>
      </PanelTabs>,
    ),
  );
  return onValueChange;
}

const tab = (name: string) => [...document.body.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === name)!;
const classes = (el: Element) => [...el.classList];

it("draws soft tabs on the control scale, tinting on hover with --dp-hover and keeping the chosen tab's tint under the pointer", async () => {
  await mount("soft");
  for (const name of ["One", "Two"]) {
    expect(classes(tab(name))).toEqual(
      expect.arrayContaining(["h-7", "hover:bg-dp-hover", "focus-visible:ring-2", "focus-visible:ring-dp-accent/70", "active:scale-[0.97]", "motion-reduce:active:scale-100"]),
    );
  }
  expect(tab("One").dataset.state).toBe("active");
  expect(classes(tab("One"))).toEqual(expect.arrayContaining(["data-active:bg-dp-accent-soft", "data-active:hover:bg-dp-accent-soft"]));
});

it("borders the chosen soft tab in the accent, in the light palette and the dark ones: the tint alone reads 1.2-1.4:1 (P2-23)", async () => {
  await mount("soft");
  const chosen = classes(tab("One"));
  // One rule for every scheme: the primitive reads the dp tokens, which each palette sets, so no `dark:` repaint is left.
  expect(chosen).toContain("data-active:border-dp-accent");
  // The primitive's own dark border, and the old transparent one, are gone: the accent is the only active border.
  expect(chosen.filter((c) => /^(dark:)?data-active:border-/.test(c))).toEqual(["data-active:border-dp-accent"]);
  expect(chosen.filter((c) => c.startsWith("dark:"))).toEqual([]);
  // The border is there at rest, transparent: choosing a tab moves nothing.
  expect(classes(tab("Two"))).toEqual(expect.arrayContaining(["border", "border-transparent"]));
});

it("moves on the motion tokens, listing the properties it transitions, and shifts nothing on hover", async () => {
  await mount("soft");
  const all = [...classes(tab("One")), ...classes(tab("Two"))].join(" ");
  expect(all).not.toMatch(/transition-all|(?<![\w-])duration-\d|(?<![\w-])ease-(out|in|in-out|linear)\b/);
  expect(classes(tab("Two"))).toEqual(expect.arrayContaining(["transition-[background-color,border-color,color,scale]", "duration-(--dp-dur-fast)", "ease-(--dp-ease-out)"]));
  // Reduced motion stops the press, not the colour fade.
  expect(classes(tab("Two"))).toEqual(expect.arrayContaining(["motion-reduce:transition-[background-color,border-color,color]", "motion-reduce:active:scale-100"]));
  expect(classes(tab("Two"))).not.toContain("motion-reduce:transition-none");
  // No hover rule touches the size, the border or the weight: nothing moves when the pointer arrives.
  expect(classes(tab("Two")).filter((c) => /^hover:(p|m|border|font|w-|h-|size)/.test(c))).toEqual([]);
});

it("draws line tabs on a hairline, the chosen one underlined in the accent, as wide as its label", async () => {
  await mount("line");
  expect(classes(document.body.querySelector('[role="tablist"]')!)).toEqual(expect.arrayContaining(["border-b", "border-dp-line"]));
  expect(classes(tab("One"))).toEqual(
    expect.arrayContaining(["h-8", "px-0", "after:bg-dp-accent", "after:duration-(--dp-dur-fast)", "after:ease-(--dp-ease-out)", "focus-visible:outline-2", "focus-visible:outline-offset-2", "focus-visible:outline-dp-accent/70", "hover:text-dp-text", "transition-[color]"]),
  );
  expect(classes(tab("One")).join(" ")).not.toContain("transition-all");
});

it("draws line tabs in a bar without a hairline of their own, the underline dropped onto the bar's by its height", async () => {
  for (const [bar, drop] of [[36, "-3px"], [40, "-5px"], [44, "-7px"]] as const) {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () =>
      root.render(
        <PanelTabs value="one">
          <PanelTabsList bar={bar}>
            <PanelTabsTrigger value="one">One</PanelTabsTrigger>
          </PanelTabsList>
        </PanelTabs>,
      ),
    );
    expect(classes(document.body.querySelector('[role="tablist"]')!)).not.toContain("border-b");
    expect(classes(tab("One"))).toEqual(expect.arrayContaining(["h-7.75", "px-0", "after:bg-dp-accent", `group-data-horizontal/tabs:after:bottom-[${drop}]`]));
    // One height and one drop: the bar's own.
    expect(classes(tab("One")).filter((c) => /^h-|after:-?bottom/.test(c))).toEqual(["h-7.75", `group-data-horizontal/tabs:after:bottom-[${drop}]`]);
    await act(async () => root.unmount());
    host.remove();
  }
  // The shared afterEach unmounts one root.
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

it("draws a bar tab's focus ring clear of its word and inside the bar, not round the label itself", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <PanelTabs value="one">
        <PanelTabsList bar={40}>
          <PanelTabsTrigger value="one">One</PanelTabsTrigger>
        </PanelTabsList>
      </PanelTabs>,
    ),
  );
  // A box of its own, 6 px past the word on each side and 2 px short of the tab above and below: in a 40 px bar the label's
  // own offset outline touched the word and the panel's top edge (2026-12-30).
  expect(classes(tab("One"))).toEqual(
    expect.arrayContaining(["focus-visible:outline-0", "focus-visible:before:absolute", "focus-visible:before:-inset-x-1.5", "focus-visible:before:inset-y-0.5", "focus-visible:before:rounded-sm", "focus-visible:before:outline-2", "focus-visible:before:outline-dp-accent/70"]),
  );
  expect(classes(tab("One"))).not.toContain("focus-visible:outline-2");
});

it("picks a tab on a bare click too, for assistive tech and scripts", async () => {
  const pick = await mount("soft");
  await act(async () => tab("Two").click());
  expect(pick).toHaveBeenCalledWith("two");
});

it("draws a panel's single-choice items like soft tabs", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <ToggleGroup type="single" value="a">
        <PanelToggleItem value="a">A</PanelToggleItem>
        <PanelToggleItem value="b">B</PanelToggleItem>
      </ToggleGroup>,
    ),
  );
  const items = [...document.body.querySelectorAll("button")];
  expect(items).toHaveLength(2);
  for (const item of items) {
    expect(classes(item)).toEqual(expect.arrayContaining(["h-7", "hover:bg-dp-hover", "focus-visible:ring-2", "focus-visible:ring-dp-accent/70", "duration-(--dp-dur-fast)", "data-[state=on]:bg-dp-accent-soft"]));
    // The chosen one is bordered in the accent, like the soft tabs (P2-23): the Toggle's choice look.
    expect(classes(item)).toEqual(expect.arrayContaining(["border", "border-transparent", "data-[state=on]:border-dp-accent", "text-xs"]));
  }
});
