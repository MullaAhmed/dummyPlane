// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { overlap } from "@/agents/groupLayout";
import { createNodeElement } from "@/canvas/nodeElement";
import { cachedElements, forgetScene, rememberScene } from "@/canvas/sceneCache";
import { goToNode } from "@/commands/goToRun";
import { TooltipProvider } from "@/components/ui/tooltip";
import { notify } from "@/mission/events";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { installOutputTabs, openOutputTab } from "./outputTabs";
import { OutputWorkspace } from "./OutputWorkspace";
import { showOutput } from "./show";

vi.mock("@excalidraw/excalidraw", () => ({ newElementWith: (e: object, patch: object) => ({ ...e, ...patch }), CaptureUpdateAction: { NEVER: "NEVER" } }));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
vi.mock("@/commands/goToRun", () => ({ goToNode: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(async () => {
  await Promise.all([import("@/openui/plainText"), import("@/openui/kit/KitOutputView")]);
}, 60_000);

const UI = 'root = Stack([Callout("error", "Failing", "x"), Button("Fix it", @ToAssistant("Fix the failing test"))])';
const state = () => workspacesStore.getState();
const names = () => state().workspaces.map((w) => w.name);

let stop: () => void;
let unmount: (() => void) | null = null;
beforeEach(async () => {
  mockIPC(() => undefined);
  vi.clearAllMocks();
  nodesStore.setState({ nodes: {} });
  await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: { title: "B", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" } });
  await nodesStore.getState().create("o1", { workspaceId: "w1", kind: "output", payload: { title: "Test run", source: "batman", ui: UI, updatedAt: Date.now() } });
  terminalStatusStore.getState().set("batman", { state: "running" });
  workspacesStore.setState({ projectId: "p1", status: "ready", activeId: "w1", workspaces: [{ id: "w1", projectId: "p1", name: "Main", position: 0, pantheon: null, kind: "canvas", folder: null }] });
  stop = installOutputTabs();
});
afterEach(() => {
  stop();
  unmount?.();
  unmount = null;
});

async function render(nodeId: string) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <TooltipProvider>
        <OutputWorkspace nodeId={nodeId} />
      </TooltipProvider>,
    ),
  );
  await act(async () => void (await vi.dynamicImportSettled()));
  unmount = () => {
    act(() => root.unmount());
    host.remove();
  };
  return host;
}
const button = (host: HTMLElement, label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label || b.getAttribute("aria-label") === label)!;

describe("an output's page", () => {
  it("draws the output under its title and who showed it, with its verdict's mark, and takes the keyboard", async () => {
    const host = await render("o1");
    expect(host.querySelector("h2")!.textContent).toBe("Test run");
    expect(host.querySelector("header")!.textContent).toContain("From Batman · Updated");
    expect(host.querySelector("[data-verdict=danger]")).not.toBeNull();
    expect(host.querySelector("[data-output-page]")!.textContent).toContain("Failing");
    expect(document.activeElement).toBe(host.querySelector("[data-output-page]"));
  });

  it("types a Button's message into its agent, and follows what the agent shows next", async () => {
    const host = await render("o1");
    await act(async () => button(host, "Fix it").click());
    expect(notify).toHaveBeenCalledWith("batman", "The user clicked “Fix it” in your output “Test run”: Fix the failing test");
    await act(async () => nodesStore.getState().update("o1", { title: "Test run 2", ui: 'root = Stack([Callout("success", "All pass", "x")])' }));
    await act(async () => void (await vi.dynamicImportSettled()));
    expect(host.querySelector("h2")!.textContent).toBe("Test run 2");
    expect(host.querySelector("[data-output-page]")!.textContent).toContain("All pass");
    expect(host.querySelector("[data-verdict=success]")).not.toBeNull();
  });

  it("goes back to the output on its canvas", async () => {
    const host = await render("o1");
    await act(async () => button(host, "Show on canvas").click());
    expect(goToNode).toHaveBeenCalledWith("w1", "o1", "Test run");
  });

  it("says when there is no such output", async () => {
    expect((await render("nope")).textContent).toBe("This output is gone");
  });
});

it("an agent that sizes the output while its tab is read changes the node on its canvas, clear of the next one, and the tab stays", async () => {
  const box = (kind: "terminal" | "output", id: string, x: number, y: number) => ({ ...createNodeElement(kind, { x, y }), id });
  await nodesStore.getState().create("o2", { workspaceId: "w1", kind: "output", payload: { title: "Other", source: "batman", ui: UI, updatedAt: 1, autoHeight: 520 } });
  rememberScene("w1", [box("terminal", "batman", 0, 0), box("output", "o1", 800, 0), box("output", "o2", 800, 600)] as never, {} as never, {}, []);
  openOutputTab("o1");
  const tab = state().activeId;
  const result = await showOutput("batman", { title: "Test run", ui: UI, output: "o1", width: 1000, height: 900 });
  expect(result.text).toContain("It is 1000 px wide and 900 px tall.");
  const live = cachedElements("w1")!.filter((e) => !e.isDeleted && e.type === "embeddable");
  expect(live.find((e) => e.id === "o1")).toMatchObject({ width: 1000, height: 900 });
  for (const [i, a] of live.entries()) for (const b of live.slice(i + 1)) expect(overlap(a, b), `${a.id} on ${b.id}`).toBe(0);
  expect(state().activeId).toBe(tab);
  forgetScene("w1");
});

describe("the tabs", () => {
  it("read their output's title as its agent changes it", () => {
    openOutputTab("o1");
    expect(names()).toEqual(["Main", "Test run"]);
    nodesStore.getState().update("o1", { title: "Test run 2" });
    expect(names()).toEqual(["Main", "Test run 2"]);
  });

  it("open nothing for a node that is no output", () => {
    openOutputTab("batman");
    openOutputTab("nope");
    expect(names()).toEqual(["Main"]);
  });

  it("go with an output taken off its canvas", async () => {
    openOutputTab("o1");
    state().select("w1");
    nodesStore.getState().close("o1");
    await vi.waitFor(() => expect(names()).toEqual(["Main"]));
  });

  it("keep what the user is reading until they leave it", async () => {
    openOutputTab("o1");
    const tab = state().activeId;
    nodesStore.getState().close("o1");
    await Promise.resolve();
    expect(state().activeId).toBe(tab);
    state().select("w1");
    await vi.waitFor(() => expect(names()).toEqual(["Main"]));
    expect(state().activeId).toBe("w1");
  });
});
