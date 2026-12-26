// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { offerWholeApp } from "./wholeApp";

function page(rights: unknown, { framed = false, large = true } = {}) {
  const change: (() => void)[] = [];
  const media = { matches: large, addEventListener: (_: string, heard: () => void) => change.push(heard) };
  const assign = vi.fn();
  document.body.replaceChildren();
  const win = { document, location: { assign }, matchMedia: () => media, fetch: async () => ({ json: async () => rights }) } as unknown as { parent: unknown };
  win.parent = framed ? {} : win;
  return { win: win as unknown as Window & typeof globalThis, assign, resize: (to: boolean) => ((media.matches = to), change.forEach((heard) => heard())) };
}
const button = () => document.querySelector("button");

it("is offered on a large screen to a browser that may, and goes there on a press alone", async () => {
  const { win, assign, resize } = page({ rights: ["chats", "app"] });
  await offerWholeApp(win);
  expect(button()?.textContent).toBe("Open the whole app");
  expect(assign).not.toHaveBeenCalled();
  resize(false);
  expect(button()).toBeNull();
  resize(true);
  button()!.click();
  expect(assign).toHaveBeenCalledWith("/app/");
});

it("is not drawn for chats only, on a small screen, in the whole app's frame, nor by an older dummyPlane", async () => {
  for (const [rights, how] of [[{ rights: ["chats"] }, {}], [{ rights: ["chats", "app"] }, { large: false }], [{ rights: ["chats", "app"] }, { framed: true }], [null, {}]] as const) {
    await offerWholeApp(page(rights, how).win);
    expect(button()).toBeNull();
  }
});
