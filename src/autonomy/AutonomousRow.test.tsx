// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStore } from "zustand";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { AutonomousRow, offersAutonomy } from "./AutonomousRow";
import { AutonomyMark } from "./AutonomyMark";

vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const claude: TerminalPayload = { title: "Loki", name: "Loki", agent: "claude", cwd: "C:/code", shell: "default", command: "" };

let host: HTMLDivElement;
let root: Root;
const render = (node: React.ReactNode) => act(async () => root.render(<TooltipProvider>{node}</TooltipProvider>));

beforeEach(async () => {
  mockIPC(() => undefined);
  nodesStore.setState({ nodes: {} });
  await nodesStore.getState().create("loki", { workspaceId: "w1", kind: "terminal", payload: claude });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  clearMocks();
  document.body.innerHTML = "";
});

/** The row as the Edit tab has it: its box shows what the agent's payload says. */
function Row() {
  const on = useStore(nodesStore, (s) => terminalOf(s.nodes.loki)?.autonomous === true);
  return <AutonomousRow nodeId="loki" on={on} />;
}

describe("the Edit tab's Autonomous row", () => {
  const box = () => host.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Autonomous"]')!;
  const click = () => act(async () => box().click());
  const written = () => terminalOf(nodesStore.getState().nodes.loki)?.autonomous;

  it("switches the agent's autonomy on with a click, and off with the next", async () => {
    await render(<Row />);
    expect(box().getAttribute("aria-checked")).toBe("false");
    await click();
    expect(written()).toBe(true);
    expect(box().getAttribute("aria-checked")).toBe("true");
    await click();
    expect(written()).toBeUndefined();
    expect(box().getAttribute("aria-checked")).toBe("false");
  });

  it("names the model that will answer for the user", async () => {
    await render(<Row />);
    const note = document.getElementById(box().getAttribute("aria-describedby")!);
    expect(note?.textContent).toContain("Fable 5.2");
  });

  it("is offered to a Claude or a Codex agent, not to a shell, a Decider nor a Manager", () => {
    expect(offersAutonomy(claude)).toBe(true);
    expect(offersAutonomy({ ...claude, agent: "codex" })).toBe(true);
    expect(offersAutonomy({ ...claude, agent: "shell" })).toBe(false);
    expect(offersAutonomy({ ...claude, decider: true })).toBe(false);
    expect(offersAutonomy({ ...claude, role: "manager" })).toBe(false);
  });
});

describe("the header's autonomy mark", () => {
  const mark = () => host.querySelector("[data-autonomy]")?.textContent;

  it("says Auto on an autonomous agent", async () => {
    await render(<AutonomyMark payload={{ ...claude, autonomous: true }} />);
    expect(mark()).toBe("Autonomous");
  });

  it("says Decider on the Decider", async () => {
    await render(<AutonomyMark payload={{ ...claude, decider: true }} />);
    expect(mark()).toBe("Decider");
  });

  it("is not drawn on a plain agent", async () => {
    await render(<AutonomyMark payload={claude} />);
    expect(mark()).toBeUndefined();
  });

  it("is not drawn on a shell, even one marked autonomous", async () => {
    await render(<AutonomyMark payload={{ ...claude, agent: "shell", autonomous: true }} />);
    expect(mark()).toBeUndefined();
  });
});
