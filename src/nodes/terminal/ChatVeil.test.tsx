// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { markSwitching } from "@/engine/viewSwitch";
import type { TerminalPayload } from "@/nodes/types";
import { ChatVeil } from "./ChatVeil";

vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base = { title: "Quill", name: "Quill", agent: "claude", cwd: "C:/example-project", shell: "default", command: "" } as const;
/** Just turned into its terminal view: its chat aside. */
const aside: TerminalPayload = { ...base, sessionId: "s-quill", underChat: true, chatAside: { threadId: "thread-quill", model: "claude-sonnet-5-5", sessionId: "s-quill", asideAt: "2026-12-23T14:00:00.000Z" } };

afterEach(() => {
  markSwitching("quill", undefined);
  document.body.innerHTML = "";
});

async function mount(payload: TerminalPayload) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ChatVeil nodeId="quill" payload={payload} />));
  return { host, unmount: () => act(async () => root.unmount()) };
}

describe("ChatVeil", () => {
  it("draws its chat, read only, over a terminal whose CLI starts, and goes when the prompt is up", async () => {
    const view = await mount(aside);
    expect(view.host.querySelector("[data-chat-veil]")).toBeNull();
    await act(async () => markSwitching("quill", "terminal", true));
    const veil = view.host.querySelector("[data-chat-veil]")!;
    expect(veil).not.toBeNull();
    // Nothing in it can be pressed or typed into.
    expect(veil.hasAttribute("inert")).toBe(true);
    await act(async () => markSwitching("quill", undefined));
    expect(view.host.querySelector("[data-chat-veil]")).toBeNull();
    await view.unmount();
  });

  it("draws nothing while the chat still waits for its agent to stop, nor on the way back", async () => {
    const view = await mount(aside);
    await act(async () => markSwitching("quill", "terminal"));
    expect(view.host.querySelector("[data-chat-veil]")).toBeNull();
    await act(async () => markSwitching("quill", "chat"));
    expect(view.host.querySelector("[data-chat-veil]")).toBeNull();
    await view.unmount();
  });
});
