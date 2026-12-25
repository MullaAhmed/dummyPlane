// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatCard } from "./ChatCard";
import { actionsOf, shownOf } from "./testShape";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
/** Who watches which element, as the browser would tell them. */
let watches: { hear: ResizeObserverCallback; element: Element }[];
const actions = actionsOf();
const card = () => host.querySelector<HTMLElement>("[data-chat]")!;
const size = (width: number, height: number) => {
  const entry = { borderBoxSize: [{ inlineSize: width, blockSize: height }] } as unknown as ResizeObserverEntry;
  return act(async () => watches.filter(({ element }) => element === card()).forEach(({ hear }) => hear([entry], {} as ResizeObserver)));
};
const held = () => [card().style.getPropertyValue("--dp-card-width"), card().style.getPropertyValue("--dp-card-height")];
const draw = (selected = false) => act(async () => root.render(<ChatCard nodeId="batman" header={<header />} shown={shownOf({})} actions={actions} selected={selected} />));

beforeEach(async () => {
  watches = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private hear: ResizeObserverCallback) {}
      observe = (element: Element) => void watches.push({ hear: this.hear, element });
      unobserve = () => undefined;
      disconnect = () => void (watches = watches.filter(({ hear }) => hear !== this.hear));
    },
  );
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await draw();
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("keeps the size it was last seen at, through its being hidden and drawn again, so nothing of it is laid out at 0 px", async () => {
  await size(556, 418);
  expect(held()).toEqual(["556px", "418px"]);
  await size(0, 0);
  await draw(true);
  expect(held()).toEqual(["556px", "418px"]);
  await size(756, 318);
  expect(held()).toEqual(["756px", "318px"]);
});

it("stops the zoom its header counter-scales by, so a zoom step styles no word of the conversation anew", () => {
  expect(card().querySelector<HTMLElement>("[data-chat-body]")!.style.getPropertyValue("--dp-zoom")).toBe("1");
  expect(card().querySelector<HTMLElement>("header")!.closest<HTMLElement>("[data-chat-body]")).toBeNull();
});

it("lets through as little of the picture behind its words as a page does; its header and foot stay bars", async () => {
  await act(async () => root.render(<ChatCard nodeId="batman" header={<header />} foot={<footer />} shown={shownOf({})} actions={actions} />));
  expect(card().querySelector("[data-chat-body]")!.classList.contains("dp-page")).toBe(true);
  expect(card().querySelectorAll(".dp-page")).toHaveLength(1);
});

it("watches nothing once it is closed", async () => {
  await act(async () => root.render(null));
  expect(watches).toHaveLength(0);
});
