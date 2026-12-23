// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GRACE_MS } from "@/components/EmptyState";
import { engineMessages } from "@/engine/messages";
import { markSwitching } from "@/engine/viewSwitch";
import { SwitchCard } from "./SwitchCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const t = engineMessages.terminal.going;

afterEach(() => {
  vi.useRealTimers();
  markSwitching("quill", undefined);
  document.body.innerHTML = "";
});

async function mount() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<SwitchCard nodeId="quill" />));
  return { host, unmount: () => act(async () => root.unmount()) };
}

describe("SwitchCard", () => {
  it("says where the agent goes once the switch outlasts the grace, and goes when the node has turned", async () => {
    vi.useFakeTimers();
    const view = await mount();
    expect(view.host.querySelector("[data-switch-card]")).toBeNull();
    await act(async () => markSwitching("quill", "terminal"));
    // A quick switch shows nothing.
    expect(view.host.querySelector("[data-switch-card]")).toBeNull();
    await act(async () => vi.advanceTimersByTime(GRACE_MS + 10));
    const card = view.host.querySelector("[data-switch-card]")!;
    expect(card.textContent).toContain(t.terminal);
    expect(card.textContent).toContain(t.terminalHint);
    await act(async () => markSwitching("quill", undefined));
    expect(view.host.querySelector("[data-switch-card]")).toBeNull();
    await view.unmount();
  });

  it("says so on the way back too", async () => {
    vi.useFakeTimers();
    const view = await mount();
    await act(async () => markSwitching("quill", "chat"));
    await act(async () => vi.advanceTimersByTime(GRACE_MS + 10));
    expect(view.host.querySelector("[data-switch-card]")!.textContent).toContain(t.chatHint);
    await view.unmount();
  });
});
