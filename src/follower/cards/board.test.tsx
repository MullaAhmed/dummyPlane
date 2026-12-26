// @vitest-environment happy-dom
/** A board in a browser: each change is an edit that names its card, and words that were not taken stay with the person. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { editNoticeStore, editWith, noticeEdit } from "../edits";
import { followerMessages } from "../messages";
import { BoardCard } from "./BoardCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
const make = vi.fn();
const card = (id: string, title: string) => ({ id, title, notes: "", priority: "none" });
const show = (title: string) =>
  nodesStore.setState({ nodes: { b: { workspaceId: "c", kind: "kanban", payload: { title: "Plan", columns: [{ id: "todo", title: "To do", cardIds: ["x", "y"] }, { id: "done", title: "Done", cardIds: ["z"] }], cards: { x: card("x", title), y: card("y", "Second"), z: card("z", "Third") } } } as unknown as NodeRecord } });
const cardOf = (words: string) => [...document.querySelectorAll<HTMLElement>("[data-card-id]")].find((one) => one.textContent?.includes(words))!;
const press = (words: string) => act(async () => [...document.querySelectorAll<HTMLElement>("button")].find((one) => one.textContent?.trim() === words)!.click());
const write = (words: string) =>
  act(async () => {
    const field = document.querySelector<HTMLInputElement>("#kanban-card-title")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(async () => {
  make.mockReset().mockResolvedValue({ id: "e1" });
  editWith({ make } as never);
  noticeEdit(null);
  show("First");
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<TooltipProvider><BoardCard nodeId="b" /></TooltipProvider>));
});
afterEach(async () => {
  await act(async () => root.unmount());
  editWith(null);
  nodesStore.setState({ nodes: {} });
  document.body.replaceChildren();
});

it("saves only the words that changed, over those the person saw", async () => {
  await act(async () => cardOf("First").click());
  await write("Mine");
  await press("Save");
  expect(make.mock.calls).toEqual([["cardEdit", { nodeId: "b", cardId: "x", set: { title: "Mine" }, was: { title: "First" } }, undefined]]);
  expect(document.querySelector("[role=dialog]")).toBeNull();
});

it("not taken, the dialog is back with the person's words and why; saved again it goes over what the card says by now", async () => {
  await act(async () => cardOf("First").click());
  await write("Mine");
  make.mockImplementationOnce(async () => (show("Theirs"), noticeEdit("changed"), null));
  await press("Save");
  expect(document.querySelector<HTMLInputElement>("#kanban-card-title")!.value).toBe("Mine");
  expect(document.querySelector("[role=dialog] [role=alert]")!.textContent).toBe(followerMessages.edits.cardChanged);
  await press("Save");
  expect(make).toHaveBeenLastCalledWith("cardEdit", { nodeId: "b", cardId: "x", set: { title: "Mine" }, was: { title: "Theirs" } }, undefined);
});

it("moves a card from the keyboard, above the one it passes, and nowhere past the ends", async () => {
  const key = (words: string, name: string) => act(async () => void cardOf(words).querySelector("[data-card-open]")!.dispatchEvent(new KeyboardEvent("keydown", { key: name, altKey: true, bubbles: true })));
  await key("Second", "ArrowUp");
  await key("First", "ArrowRight");
  expect(make.mock.calls.map(([, args]) => args as object)).toEqual([
    { nodeId: "b", cardId: "y", columnId: "todo", before: "x" },
    { nodeId: "b", cardId: "x", columnId: "done", before: null },
  ]);
  await key("First", "ArrowUp");
  await key("First", "ArrowLeft");
  expect(make).toHaveBeenCalledTimes(2);
});

it("a card deleted names the words it had, and offers its Undo", async () => {
  await act(async () => cardOf("Third").click());
  await press("Delete");
  expect(make).toHaveBeenCalledWith("cardGone", { nodeId: "b", cardId: "z", was: { title: "Third", notes: "" } }, undefined);
  expect(editNoticeStore.getState()).toMatchObject({ text: followerMessages.edits.gone.card, undo: "e1" });
});
