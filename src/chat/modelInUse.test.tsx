// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ChatBody } from "./ChatBody";
import { actionsOf, shownOf } from "./testShape";

vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("marks the model in use though it is not one of the four, and keeps it on the list once another is picked", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const show = (model: string) => act(async () => root.render(<ChatBody shown={shownOf({ model })} actions={actionsOf()} />));
  const list = async () => {
    await act(async () => void host.querySelector('[aria-label^="Model:"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    const rows = [...document.querySelectorAll('[role="menuitemradio"]')].map((row) => [row.textContent, row.getAttribute("aria-checked")]);
    await act(async () => void document.querySelector('[role="menu"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    return rows;
  };
  await show("claude-opus-5-5");
  expect(await list()).toContainEqual(["Opus 5.5", "true"]);
  await show("claude-opus-5-6");
  const after = await list();
  expect(after).toContainEqual(["Opus 5.6", "true"]);
  expect(after).toContainEqual(["Opus 5.5", "false"]);
  await act(async () => root.unmount());
});
