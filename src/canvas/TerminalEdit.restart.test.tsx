// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { launchSettingsOf } from "@/nodes/terminal/launch";
import type { TerminalPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { usageStore } from "@/usage/usageStore";
import { resetLaunchRestarts } from "./launchRestart";
import { forgetStartedChoice } from "./startedChoice";
import { TerminalEdit } from "./TerminalEdit";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately" }, mutateElement: vi.fn() }));
// The restart itself is the registry's: here, only that it is asked, and for which terminal.
const { resumeTerminal } = vi.hoisted(() => ({ resumeTerminal: vi.fn() }));
vi.mock("@/nodes/terminal/registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/nodes/terminal/registry")>()),
  resumeTerminal,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PROJECT = "proj1";
const FOLDER = "D:/repo";
const SESSION = "3d8f2a61-7c4e-4b19-a5d0-6e2f9c1b8a47";

let host: HTMLDivElement;
let root: Root;

const terminal = (patch: Partial<TerminalPayload> = {}): TerminalPayload => ({
  title: "Batman · api",
  name: "Batman",
  agent: "claude",
  cwd: FOLDER,
  shell: "default",
  command: "",
  sessionId: SESSION,
  ...patch,
});

beforeEach(() => {
  // A change to a node is saved a moment later; the save has nowhere to go in a test.
  mockIPC(() => undefined);
  resumeTerminal.mockClear();
  projectsStore.setState({
    projects: [{ id: PROJECT, name: "Repo", path: FOLDER, position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }],
    activeId: PROJECT,
    view: "project",
  });
  workspacesStore.setState({
    projectId: PROJECT,
    workspaces: [{ id: "w1", projectId: PROJECT, name: "Main", position: 0, pantheon: null, kind: "canvas", folder: null }],
    activeId: "w1",
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  // What waits goes with the test, not with the panel's unmount (which would restart it).
  resetLaunchRestarts();
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  forgetStartedChoice("t1");
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.setState({ statuses: {}, restarts: {} });
  agentActivityStore.setState({ activities: {} });
  usageStore.setState({ sessions: {}, launchedAt: {} });
  clearMocks();
});

/** A running terminal whose process started with `payload` as it is, its panel open. */
async function show(payload: TerminalPayload) {
  nodesStore.setState({ nodes: { t1: { workspaceId: "w1", kind: "terminal", payload: { ...payload, launched: launchSettingsOf(payload) } } } });
  terminalStatusStore.getState().set("t1", { state: "running" });
  await act(async () => root.render(<TerminalEdit nodeId="t1" onFold={() => undefined} />));
}

const select = (label: string) => host.querySelector<HTMLButtonElement>(`button[role='combobox'][aria-label="${label}"]`);
/** Opens a select with the keyboard and picks an option by its label, as a user does (SelectionPanel.test.tsx). */
async function pick(label: string, option: string) {
  // Radix scrolls the chosen option into view; happy-dom has no layout to do it with.
  const scrollIntoView = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = () => undefined;
  try {
    await act(async () => {
      select(label)!.focus();
      select(label)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    const found = [...document.body.querySelectorAll<HTMLElement>("[role='option']")].find((o) => o.textContent === option)!;
    await act(async () => {
      found.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType: "mouse", button: 0 }));
      found.click();
    });
  } finally {
    Element.prototype.scrollIntoView = scrollIntoView;
  }
}

const line = () => host.querySelector<HTMLElement>("[data-restart-line]");
const restartButton = () => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Restart now");
const payloadOf = () => (nodesStore.getState().nodes.t1 as { payload: TerminalPayload }).payload;
/** Time passes in the panel: the quiet's timer runs, and what it does is drawn. */
const wait = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));

describe("a launch setting changed in a running terminal's panel", () => {
  beforeEach(() => {
    // Only the timers that count: the quiet's, not the animation frames and microtasks the panel draws with.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  it("restarts it by itself after a quiet moment, and says so meanwhile", async () => {
    await show(terminal());
    expect(line()).toBeNull();
    await pick("Permissions", "Edit files");
    expect(payloadOf().permission).toBe("edits");
    expect(line()?.textContent).toBe("Restarts with the new settings in a moment");
    expect(restartButton()).toBeDefined();
    await wait(1900);
    expect(resumeTerminal).not.toHaveBeenCalled();
    await wait(200);
    expect(resumeTerminal).toHaveBeenCalledTimes(1);
    expect(resumeTerminal).toHaveBeenCalledWith("t1");
    await wait(10_000);
    expect(resumeTerminal).toHaveBeenCalledTimes(1);
  });

  it("restarts nothing, and shows no line, when the change is put back before the quiet ends", async () => {
    await show(terminal());
    await pick("Permissions", "Edit files");
    expect(line()).not.toBeNull();
    await wait(1000);
    await pick("Permissions", "Claude's settings");
    expect(payloadOf().permission).toBeUndefined();
    expect(line()).toBeNull();
    expect(restartButton()).toBeUndefined();
    await wait(10_000);
    expect(resumeTerminal).not.toHaveBeenCalled();
  });

  it("waits for its agent while it works, says so, and restarts at once from 'Restart now'", async () => {
    await show(terminal());
    await act(async () => agentActivityStore.setState({ activities: { t1: { activity: "working", since: Date.now() } } }));
    await pick("Permissions", "Edit files");
    expect(line()?.textContent).toBe("Restarts with the new settings in a moment");
    await wait(2100);
    expect(line()?.textContent).toBe("Restarts with the new settings when it finishes");
    expect(resumeTerminal).not.toHaveBeenCalled();
    await act(async () => restartButton()!.click());
    expect(resumeTerminal).toHaveBeenCalledTimes(1);
    expect(resumeTerminal).toHaveBeenCalledWith("t1");
    // Nothing waits any more: its turn ending restarts nothing a second time.
    await act(async () => agentActivityStore.setState({ activities: { t1: { activity: "idle", since: Date.now() } } }));
    await wait(10_000);
    expect(resumeTerminal).toHaveBeenCalledTimes(1);
  });

  it("restarts it once its agent's turn is over", async () => {
    await show(terminal());
    await act(async () => agentActivityStore.setState({ activities: { t1: { activity: "working", since: Date.now() } } }));
    await pick("Permissions", "Edit files");
    await wait(2100);
    expect(resumeTerminal).not.toHaveBeenCalled();
    await act(async () => agentActivityStore.setState({ activities: { t1: { activity: "idle", since: Date.now() } } }));
    expect(resumeTerminal).toHaveBeenCalledTimes(1);
  });

  it("restarts at once when the panel folds, whatever time is left of the quiet", async () => {
    await show(terminal());
    await pick("Permissions", "Edit files");
    await wait(300);
    expect(resumeTerminal).not.toHaveBeenCalled();
    await act(async () => root.render(null));
    expect(resumeTerminal).toHaveBeenCalledTimes(1);
    expect(resumeTerminal).toHaveBeenCalledWith("t1");
    await wait(10_000);
    expect(resumeTerminal).toHaveBeenCalledTimes(1);
  });

  it("leaves a Codex terminal with no conversation yet to the click: a restart starts a new one", async () => {
    await show(terminal({ agent: "codex", sessionId: undefined }));
    await pick("Permissions", "Edit files");
    expect(payloadOf().permission).toBe("edits");
    expect(line()?.textContent).toBe("A restart starts a new conversation");
    expect(restartButton()).toBeDefined();
    await wait(10_000);
    expect(resumeTerminal).not.toHaveBeenCalled();
    await act(async () => root.render(null));
    expect(resumeTerminal).not.toHaveBeenCalled();
  });
});
