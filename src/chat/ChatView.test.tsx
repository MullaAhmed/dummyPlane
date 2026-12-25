// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatView } from "./ChatView";
import { actionsOf, shownOf } from "./testShape";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const shown = shownOf({ name: "Storm" });
const actions = actionsOf();

let root: Root | undefined;
let host: HTMLDivElement;

async function view(onShowOnCanvas: () => void = vi.fn()) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(<ChatView agent="claude" state={{ dot: "done", label: "Ready" }} folder="C:/Projects/example-project" shown={shown} actions={actions} onShowOnCanvas={onShowOnCanvas} />),
  );
}

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

describe("the chat view", () => {
  it("names the agent, where it stands and its folder in its head", async () => {
    await view();
    const head = host.querySelector("header")!;
    expect(head.querySelector("h2")!.textContent).toBe("Storm");
    expect(head.textContent).toContain("Ready");
    expect(head.textContent).toContain("C:/Projects/example-project");
  });

  it("calls back on Show on canvas", async () => {
    const onShowOnCanvas = vi.fn();
    await view(onShowOnCanvas);
    const show = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Show on canvas")!;
    await act(async () => show.click());
    expect(onShowOnCanvas).toHaveBeenCalledOnce();
  });

  it("has no panel beside the conversation when there is nothing to show in it", async () => {
    await view();
    expect(host.querySelector("aside")).toBeNull();
  });
});
