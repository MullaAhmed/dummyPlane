// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TerminalPayload } from "@/nodes/types";

vi.mock("@excalidraw/excalidraw", () => ({ newElementWith: (e: object, fields: object) => ({ ...e, ...fields }) }));
vi.mock("@/engine/continueAsChat", () => ({ continueAsChat: vi.fn(() => Promise.resolve({ ok: true })), whyNotConvertible: vi.fn(() => null) }));
vi.mock("./chatViewStore", () => ({ showOnCanvas: vi.fn() }));

import { continueAsChat, whyNotConvertible } from "@/engine/continueAsChat";
import { showOnCanvas } from "./chatViewStore";
import { TerminalAgentView } from "./TerminalAgentView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const claude: TerminalPayload = { title: "Claude · api", name: "Bruce", agent: "claude", cwd: "C:/code/example-project", shell: "pwsh", command: "", sessionId: "s1" };
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

async function mount(payload: TerminalPayload) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<TerminalAgentView nodeId="bruce" payload={payload} menu={null} />));
}
const button = (words: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === words);

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.clearAllMocks();
});

describe("an agent that runs in a terminal, in the Chat view", () => {
  it("an old Claude terminal opens as a chat, or goes to its card", async () => {
    await mount(claude);
    expect(host.textContent).toContain("Runs in a terminal on the canvas");
    await act(async () => button("Open as a chat")!.click());
    expect(continueAsChat).toHaveBeenCalledWith("bruce");
    await act(async () => button("Show on canvas")!.click());
    expect(showOnCanvas).toHaveBeenCalledWith("bruce");
  });

  it("says why it cannot open as a chat now, and does nothing on a press", async () => {
    vi.mocked(whyNotConvertible).mockReturnValue("It is at work: wait for it to finish, or stop it first");
    await mount(claude);
    expect(host.textContent).toContain("It is at work");
    expect(button("Open as a chat")!.getAttribute("aria-disabled")).toBe("true");
    // Greyed as every filled button (components/ui/button.tsx): by its ink, not a grey slab.
    expect([...button("Open as a chat")!.classList]).toEqual(expect.arrayContaining(["aria-disabled:bg-dp-field", "aria-disabled:text-dp-text-3"]));
    expect(button("Open as a chat")!.className).not.toContain("aria-disabled:opacity-50");
    await act(async () => button("Open as a chat")!.click());
    expect(continueAsChat).not.toHaveBeenCalled();
    vi.mocked(whyNotConvertible).mockReturnValue(null);
  });

  it("another CLI's has only the way to its card", async () => {
    await mount({ ...claude, name: "Robin", agent: "codex", sessionId: undefined });
    expect(button("Open as a chat")).toBeUndefined();
    expect(button("Show on canvas")).toBeDefined();
  });
});
