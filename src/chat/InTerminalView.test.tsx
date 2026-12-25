// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { continueAsChat, whyNotConvertible } from "@/engine/continueAsChat";
import type { TerminalPayload } from "@/nodes/types";
import { showOnCanvas } from "./chatViewStore";
import { InTerminalView } from "./InTerminalView";

vi.mock("@/engine/continueAsChat", () => ({ continueAsChat: vi.fn(async () => ({ ok: true })), whyNotConvertible: vi.fn(() => null) }));
vi.mock("@/engine/continueAsTerminal", () => ({ continueAsTerminal: vi.fn(), whyNotTerminal: vi.fn(() => null) }));
vi.mock("./chatViewStore", () => ({ showOnCanvas: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const aside: TerminalPayload = {
  title: "Quill",
  name: "Quill",
  agent: "claude",
  cwd: "C:/example-project",
  shell: "default",
  command: "",
  sessionId: "s-quill",
  underChat: true,
  chatAside: { threadId: "thread-quill", model: "claude-sonnet-5-6", sessionId: "s-quill", asideAt: "2026-12-22T14:00:00.000Z" },
};

beforeEach(() => {
  vi.mocked(whyNotConvertible).mockReturnValue(null);
});

afterEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = "";
});

async function mount(payload: TerminalPayload = aside) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<InTerminalView nodeId="quill" payload={payload} menu={<button type="button">Menu</button>} />));
  const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text)!;
  return { host, button, unmount: () => act(async () => root.unmount()) };
}

describe("a chat in terminal view, in the Chat view", () => {
  it("says it is in terminal view, under the agent's name, with the switch and the menu in its header", async () => {
    const view = await mount();
    expect(view.host.querySelector("h2")?.textContent).toBe("Quill");
    expect(view.host.querySelector('[role="status"]')?.textContent).toBe("In terminal view");
    expect(view.host.querySelector("[data-in-terminal]")).not.toBeNull();
    expect(view.host.querySelector('[data-agent-view="terminal"]')).not.toBeNull();
    expect(view.button("Menu")).toBeDefined();
    // No message field: nothing is sent from here.
    expect(view.host.querySelector("textarea")).toBeNull();
    await view.unmount();
  });

  it("goes back to chat view on Back to chat view", async () => {
    const view = await mount();
    await act(async () => view.button("Back to chat view").click());
    expect(continueAsChat).toHaveBeenCalledWith("quill");
    await view.unmount();
  });

  it("takes the person to the card on Show on canvas", async () => {
    const view = await mount();
    await act(async () => view.button("Show on canvas").click());
    expect(showOnCanvas).toHaveBeenCalledWith("quill");
    expect(continueAsChat).not.toHaveBeenCalled();
    await view.unmount();
  });

  it("says why it cannot go back now, and Back to chat view then calls nothing", async () => {
    vi.mocked(whyNotConvertible).mockReturnValue("It is working: it switches once it rests");
    const view = await mount();
    expect(view.host.textContent).toContain("It is working: it switches once it rests");
    expect(view.button("Back to chat view").getAttribute("aria-disabled")).toBe("true");
    // Greyed as every filled button (components/ui/button.tsx): by its ink, not a grey slab.
    expect([...view.button("Back to chat view").classList]).toEqual(expect.arrayContaining(["aria-disabled:bg-dp-field", "aria-disabled:text-dp-text-3"]));
    expect(view.button("Back to chat view").className).not.toContain("aria-disabled:opacity-50");
    await act(async () => view.button("Back to chat view").click());
    expect(continueAsChat).not.toHaveBeenCalled();
    await view.unmount();
  });

  it("warns, while it can go back, that Remote Control ends when it does", async () => {
    const view = await mount({ ...aside, remoteControl: true });
    expect(view.host.textContent).toContain("Remote Control ends when it goes back to chat view");
    await view.unmount();
    const plain = await mount();
    expect(plain.host.textContent).not.toContain("Remote Control");
    await plain.unmount();
  });
});
