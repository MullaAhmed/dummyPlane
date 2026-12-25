// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { canvasStore, EMPTY_VIEW } from "@/canvas/canvasStore";
import type { Links } from "@/agents/wires";
import type { TerminalPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { uiStore } from "@/store/ui";
import { relaunchTerminal } from "./registry";
import { TerminalNode } from "./TerminalNode";
import { tabTo } from "@/components/ui/tabTo";
import { usageStore } from "@/usage/usageStore";
import type { SessionUsage } from "@/usage/usage";
import { forgetWorktrees, keepWorkplace } from "./worktree";
import { hintOf } from "@/shell/hintOf.testing";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("./useTerminalHost", () => ({ useTerminalHost: () => undefined }));
vi.mock("./registry", () => ({ relaunchTerminal: vi.fn(), stopTerminal: vi.fn(), layoutTerminal: vi.fn(), xtermOf: vi.fn(), terminalText: vi.fn(() => ""), focusTerminal: vi.fn() }));
vi.mock("./minimize", () => ({ expandTerminal: vi.fn(() => true), minimizeTerminal: vi.fn(() => true), settleMinimizedSize: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const batman: TerminalPayload = { title: "Fix the login form", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" };

let canvas: HTMLDivElement;
let host: HTMLDivElement;
let root: Root;

async function show(payload: TerminalPayload = batman, links: Record<string, Links> = {}) {
  await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload });
  await nodesStore.getState().create("atlas", { workspaceId: "w1", kind: "fleet", payload: { name: "Atlas" } });
  await nodesStore.getState().create("cyclops", { workspaceId: "w1", kind: "fleet", payload: { name: "Cyclops" } });
  canvasStore.setState({ nodeIds: ["batman", "atlas", "cyclops"], frames: [], view: EMPTY_VIEW, links });
  canvas = document.createElement("div");
  canvas.className = "excalidraw";
  host = document.createElement("div");
  canvas.append(host);
  document.body.append(canvas);
  root = createRoot(host);
  await act(async () => root.render(<TerminalNode nodeId="batman" />));
}

beforeEach(() => {
  mockIPC(() => undefined);
  // The router as before Settings had one: only a switch set on routes. The global setting has its own tests.
  modelRouterStore.setState({ on: false, levels: {} });
  vi.mocked(relaunchTerminal).mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  canvasStore.setState({ nodeIds: [], frames: [], links: {} });
  terminalStatusStore.setState({ statuses: {} });
  agentActivityStore.setState({ activities: {} });
  uiStore.setState({ linking: null });
  clearMocks();
  document.body.replaceChildren();
});

const foot = () => host.querySelector<HTMLElement>("[data-agent-foot]");
const statusLine = () => foot()!.querySelector<HTMLElement>("[data-status-line]")!;
const field = () => foot()!.querySelector<HTMLTextAreaElement>("textarea");
const linkButton = () => foot()!.querySelector<HTMLButtonElement>("[data-link-toggle]");

describe("the status line under an agent's terminal", () => {
  it("says where the agent stands, for how long, and which fleet commands it", async () => {
    terminalStatusStore.setState({ statuses: { batman: { state: "running" } } });
    agentActivityStore.setState({ activities: { batman: { activity: "working", since: Date.now() - 4 * 60_000 } } });
    await show(batman, { atlas: { nodeIds: ["batman"], groupIds: [] }, cyclops: { nodeIds: [], groupIds: [] } });
    expect(statusLine().textContent).toContain("Working · 4 min · from Atlas");
    expect(statusLine().querySelector("[data-status]")!.getAttribute("data-status")).toBe("working");
  });

  it("says Done, not Ready, once the agent reported done and rests, its dot the ok ring", async () => {
    terminalStatusStore.setState({ statuses: { batman: { state: "running" } } });
    agentActivityStore.setState({ activities: { batman: { activity: "idle", since: Date.now() - 4 * 60_000 } } });
    await show({ ...batman, lastReport: { status: "done", summary: "Login fixed" } });
    expect(statusLine().textContent).toContain("Done · 4 min");
    expect(statusLine().textContent).not.toContain("Ready");
    expect(statusLine().querySelector("[data-status]")!.getAttribute("data-status")).toBe("done");
  });

  it("says Blocked or Failed likewise, and Working as soon as the agent works again", async () => {
    terminalStatusStore.setState({ statuses: { batman: { state: "running" } } });
    agentActivityStore.setState({ activities: { batman: { activity: "idle", since: Date.now() } } });
    await show({ ...batman, lastReport: { status: "blocked", summary: "Needs a key" } });
    expect(statusLine().textContent).toContain("Blocked");
    expect(statusLine().querySelector("[data-status]")!.getAttribute("data-status")).toBe("waiting");
    await act(async () => nodesStore.getState().update("batman", { lastReport: { status: "failed", summary: "Broke" } }));
    expect(statusLine().textContent).toContain("Failed");
    expect(statusLine().querySelector("[data-status]")!.getAttribute("data-status")).toBe("error");
    await act(async () => agentActivityStore.setState({ activities: { batman: { activity: "working", since: Date.now() } } }));
    expect(statusLine().textContent).toContain("Working");
    expect(statusLine().querySelector("[data-status]")!.getAttribute("data-status")).toBe("working");
  });

  it("tells no time it does not know: a stopped process is not dated", async () => {
    await show();
    // Only its state, then the router and Link, always at the end of the line.
    expect(statusLine().textContent).toBe("StoppedRouterLink");
    expect(linkButton()!.textContent).toBe("Link");
    expect(statusLine().querySelector("[data-status]")!.getAttribute("data-status")).toBe("stopped");
  });

  it("is the agent's one status: the header no longer repeats it", async () => {
    terminalStatusStore.setState({ statuses: { batman: { state: "running" } } });
    agentActivityStore.setState({ activities: { batman: { activity: "waiting", since: Date.now() } } });
    await show();
    expect(host.querySelectorAll("[data-terminal] [data-status]")).toHaveLength(1);
    expect(host.querySelector("header [data-status]")).toBeNull();
    expect(statusLine().querySelector("[data-status]")!.getAttribute("data-status")).toBe("waiting");
  });

  it("is not there for a plain shell or a custom command: their header keeps their status", async () => {
    await show({ ...batman, agent: "shell" });
    expect(foot()).toBeNull();
    expect(host.querySelector("header [data-status]")).not.toBeNull();
    await act(async () => root.unmount());
    document.body.replaceChildren();
    await show({ ...batman, agent: "custom", command: "make" });
    expect(foot()).toBeNull();
  });

  it("is not there while the terminal is minimized: the card says it", async () => {
    await show({ ...batman, minimized: true });
    expect(foot()).toBeNull();
    expect(host.querySelector("[data-minimized]")).not.toBeNull();
  });
});

describe("the model router's switch, beside Link", () => {
  const router = () => foot()?.querySelector<HTMLButtonElement>("[data-foot-router]") ?? null;
  const payloadOf = () => nodesStore.getState().nodes.batman?.payload as TerminalPayload;

  it("sits just before Link, named Model router with its word on show, off until it is turned on", async () => {
    await show();
    const button = router()!;
    expect(button).not.toBeNull();
    expect(button.textContent).toBe("Router");
    // One name, holding the word it shows, its state in aria-pressed: "Model router, toggle button, not pressed".
    expect(button.getAttribute("aria-label")).toBe("Model router");
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(button.getAttribute("data-router")).toBe("off");
    expect(button.hasAttribute("aria-disabled")).toBe(false);
    expect(button.nextElementSibling).toBe(linkButton());
  });

  it("stays on until it is turned off, saved in the terminal's payload at once, and never asks for a restart", async () => {
    await show({ ...batman, model: "claude-haiku-5-5" });
    await act(async () => router()!.click());
    expect(payloadOf().router).toBe(true);
    expect(router()!.getAttribute("aria-pressed")).toBe("true");
    expect(router()!.getAttribute("data-router")).toBe("on");
    // The model it chose stays: the router only speaks when a sub-task with a level comes.
    expect(payloadOf().model).toBe("claude-haiku-5-5");
    expect(relaunchTerminal).not.toHaveBeenCalled();
    await act(async () => router()!.click());
    expect(payloadOf().router).toBe(false);
    expect(router()!.getAttribute("aria-pressed")).toBe("false");
  });

  it("is on a Codex terminal too, and shows Settings' router while its own switch is unset; each click stores its state", async () => {
    modelRouterStore.setState({ on: true });
    await show({ ...batman, agent: "codex" });
    expect(router()!.getAttribute("aria-pressed")).toBe("true");
    await act(async () => router()!.click());
    expect(payloadOf().router).toBe(false);
    await act(async () => router()!.click());
    expect(payloadOf().router).toBe(true);
    // On is stored as set, the state Settings gives: it holds when Settings is turned off.
    await act(async () => modelRouterStore.setState({ on: false }));
    expect(router()!.getAttribute("aria-pressed")).toBe("true");
  });

  describe("where it has nothing to route (a CLI without dummyPlane's tools, a Manager)", () => {
    const CASES = [
      { name: "Gemini", payload: { agent: "gemini" }, why: "Gemini can't open sub-agents, so the router has nothing to route here" },
      { name: "Aider", payload: { agent: "aider" }, why: "Aider can't open sub-agents, so the router has nothing to route here" },
      { name: "a Manager", payload: { role: "manager", fleet: "atlas" }, why: "A Manager opens no sub-agents; its Fleet's switch routes the mission" },
    ] as const;

    it.each(CASES)("shows $name's switch greyed out and off, and says why in its description", async ({ payload, why }) => {
      await show({ ...batman, ...payload } as TerminalPayload);
      const button = router()!;
      // aria-disabled, not disabled: it stays in the tab order, and the pointer reaches its hint.
      expect(button.getAttribute("aria-disabled")).toBe("true");
      expect(button.disabled).toBe(false);
      expect(button.getAttribute("aria-pressed")).toBe("false");
      // Greyed by its ink, not by opacity: a faded control fell under 3:1 (theme/legibility.test.ts).
      expect(button.className.split(/\s+/)).toEqual(expect.arrayContaining(["text-dp-text-3", "hover:text-dp-text-3"]));
      expect(button.className.split(/\s+/)).not.toContain("opacity-50");
      expect(document.getElementById(button.getAttribute("aria-describedby")!)?.textContent).toBe(why);
    });

    it.each(CASES)("changes nothing when $name's switch is pressed, even with Settings' router on and a stale switch stored", async ({ payload }) => {
      modelRouterStore.setState({ on: true });
      await show({ ...batman, ...payload, router: true } as TerminalPayload);
      const before = JSON.stringify(nodesStore.getState().nodes);
      expect(router()!.getAttribute("aria-pressed")).toBe("false");
      await act(async () => router()!.click());
      await act(async () => router()!.click());
      expect(JSON.stringify(nodesStore.getState().nodes)).toBe(before);
      expect(payloadOf().router).toBe(true);
      expect(modelRouterStore.getState().on).toBe(true);
      expect(router()!.getAttribute("aria-pressed")).toBe("false");
    });
  });
});

describe("Link from the agent's end", () => {
  it("starts the link mode for this agent, and ends it with Done", async () => {
    await show(batman, { atlas: { nodeIds: [], groupIds: [] } });
    expect(linkButton()!.textContent).toBe("Link");
    await act(async () => linkButton()!.click());
    expect(uiStore.getState().linking).toBe("batman");
    expect(linkButton()!.textContent).toBe("Done");
    expect(linkButton()!.getAttribute("aria-pressed")).toBe("true");
    await act(async () => linkButton()!.click());
    expect(uiStore.getState().linking).toBeNull();
  });

  it("says what it does in the app's hint, never a native title, and keeps it shut while linking (P2 #20)", async () => {
    await show(batman, {});
    const tooltip = () => document.querySelector('[role="tooltip"]')?.textContent ?? null;
    const later = () => act(async () => new Promise((resolve) => setTimeout(resolve, 450)));
    expect(linkButton()!.hasAttribute("title")).toBe(false);
    await act(async () => tabTo(linkButton()!));
    await later();
    expect(tooltip()).toBe("Link this agent to another agent, a fleet or a Kanban board");
    const button = linkButton();
    await act(async () => linkButton()!.click());
    await later();
    // The same button, still focused: "Done" says it, no hint over it.
    expect(linkButton()).toBe(button);
    expect(linkButton()!.hasAttribute("title")).toBe(false);
    expect(tooltip()).toBeNull();
  });

  it("is always offered: two agents link without any fleet, and one already commanding it does not hide it", async () => {
    await show(batman, {});
    expect(linkButton()).not.toBeNull();
    await act(async () => canvasStore.setState({ links: { atlas: { nodeIds: ["batman"], groupIds: [] } } }));
    expect(linkButton()).not.toBeNull();
  });
});

describe("the foot of an agent's terminal", () => {
  it("holds no message field: an agent is messaged from the command bar, where selecting it puts its @ chip", async () => {
    await show();
    expect(field()).toBeNull();
    expect(foot()!.querySelector('button[aria-label="Send"]')).toBeNull();
    expect(foot()!.querySelector("[data-message-line]")).toBeNull();
    // Its one line: the status, then Link.
    expect(foot()!.children).toHaveLength(1);
    expect(foot()!.firstElementChild).toBe(statusLine());
  });

  it("keeps every key typed in the foot from the canvas: Backspace there would delete the node", async () => {
    await show(batman, { atlas: { nodeIds: [], groupIds: [] } });
    const seen = vi.fn();
    canvas.addEventListener("keydown", seen);
    for (const key of ["Backspace", "Delete", "Escape", "a"]) {
      await act(async () => void linkButton()!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
    }
    expect(seen).not.toHaveBeenCalled();
  });
});

describe("the worktree an agent works in", () => {
  const answering = (worktrees: Record<string, unknown>, asked: string[] = []) =>
    mockIPC((command, args) => {
      if (command !== "git_worktree") return undefined;
      const path = (args as { path: string }).path;
      asked.push(path);
      return worktrees[path] ?? null;
    });

  beforeEach(() => {
    forgetWorktrees();
    usageStore.setState({ sessions: {}, launchedAt: {} });
  });

  it("names it and its branch in the status line, its whole folder in the hint", async () => {
    answering({ "C:/code": { root: "C:/code/.claude/worktrees/auth-fix", branch: "dummyplane/auth", linked: true } });
    await show();
    await act(async () => undefined);
    const fact = statusLine().querySelector<HTMLElement>("[data-worktree]")!;
    expect(fact.textContent).toBe("Worktree auth-fix (dummyplane/auth)");
    expect(statusLine().textContent).toContain(" · Worktree auth-fix (dummyplane/auth)");
    expect(await hintOf(fact)).toBe("Worktree C:/code/.claude/worktrees/auth-fix · branch dummyplane/auth");
  });

  it("says the branch once when the worktree is named after it, and calls the repository's own the main one", async () => {
    answering({ "C:/code": { root: "C:/code", branch: "code", linked: false } });
    await show();
    await act(async () => undefined);
    const fact = statusLine().querySelector<HTMLElement>("[data-worktree]")!;
    expect(fact.textContent).toBe("Worktree code");
    expect(await hintOf(fact)).toBe("Main worktree C:/code · branch code");
  });

  it("follows the folder its Claude says it works in now, a worktree it entered", async () => {
    const asked: string[] = [];
    answering(
      {
        "C:/code": { root: "C:/code", branch: "main", linked: false },
        "C:/code/.claude/worktrees/auth": { root: "C:/code/.claude/worktrees/auth", branch: "auth", linked: true },
      },
      asked,
    );
    await show();
    await act(async () => undefined);
    expect(statusLine().querySelector("[data-worktree]")!.textContent).toBe("Worktree code (main)");
    await act(async () => {
      usageStore.setState({ sessions: { s1: { ...reported, cwd: "C:/code/.claude/worktrees/auth" } } });
    });
    await act(async () => undefined);
    expect(statusLine().querySelector("[data-worktree]")!.textContent).toBe("Worktree auth");
    expect(asked).toEqual(["C:/code", "C:/code/.claude/worktrees/auth"]);
  });

  // The user, 2026-11-29: "agents need to show what worktree they are working in". Regression: since worktrees stand
  // outside the project's folder, Claude's status line names the project's after every command, and so did the foot.
  it("names the worktree its calls say it works in, though its shell is back in the project, until its work is there again", async () => {
    const auth = { root: "C:/code.worktrees/auth", branch: "fix/auth", linked: true };
    answering({ "C:/code": { root: "C:/code", branch: "main", linked: false }, "C:/code.worktrees/auth": auth });
    terminalStatusStore.setState({ statuses: { batman: { state: "running" } } });
    usageStore.setState({ sessions: { s1: { ...reported, cwd: "C:/code" } } });
    await show({ ...batman, sessionId: "s1" });
    await act(async () => undefined);
    const fact = () => statusLine().querySelector<HTMLElement>("[data-worktree]")!;
    expect(fact().textContent).toBe("Worktree code (main)");
    await act(async () => keepWorkplace({ nodeId: "batman", folder: "C:/code.worktrees/auth", sessionId: "s1" }));
    expect(fact().textContent).toBe("Worktree auth (fix/auth)");
    expect(await hintOf(fact())).toBe("Worktree C:/code.worktrees/auth · branch fix/auth");
    // Its next status line says the project again: the worktree stays.
    await act(async () => usageStore.setState({ sessions: { s1: { ...reported, cwd: "C:/code", at: reported.at + 1 } } }));
    expect(fact().textContent).toBe("Worktree auth (fix/auth)");
    await act(async () => keepWorkplace({ nodeId: "batman", folder: "C:/code", sessionId: "s1" }));
    expect(fact().textContent).toBe("Worktree code (main)");
  });

  it("goes back to its folder's once the worktree it worked in is removed", async () => {
    answering({ "C:/code": { root: "C:/code", branch: "main", linked: false } });
    await show({ ...batman, sessionId: "s1", worksIn: { folder: "C:/code.worktrees/auth", sessionId: "s1" } });
    await act(async () => undefined);
    expect(statusLine().querySelector("[data-worktree]")!.textContent).toBe("Worktree code (main)");
  });

  it("stays on screen while the agent moves within its worktree, no blink at each cd", async () => {
    const asked: string[] = [];
    const auth = { root: "C:/code", branch: "auth", linked: false };
    answering({ "C:/code": auth, "C:/code/src-tauri": auth }, asked);
    await show();
    await act(async () => undefined);
    const before = statusLine().querySelector<HTMLElement>("[data-worktree]")!;
    await act(async () => {
      usageStore.setState({ sessions: { s1: { ...reported, cwd: "C:/code/src-tauri" } } });
    });
    await act(async () => undefined);
    expect(asked).toEqual(["C:/code", "C:/code/src-tauri"]);
    // The same element all along: it was never taken off while the new folder was read.
    expect(before.isConnected).toBe(true);
    expect(statusLine().querySelector("[data-worktree]")).toBe(before);
  });

  it("shows none outside a git repository", async () => {
    answering({});
    await show();
    await act(async () => undefined);
    expect(statusLine().querySelector("[data-worktree]")).toBeNull();
  });
});

describe("the Decider's header and foot", () => {
  // 2026-12-17, the user: "it needs to show that it is another agent, not the same as the agents working".
  const decider: TerminalPayload = { ...batman, name: "Decider", title: "Answers for the autonomous agents", decider: true, model: "claude-fable-5-2" };

  async function showDecider() {
    await nodesStore.getState().create("thor", { workspaceId: "w1", kind: "terminal", payload: { ...batman, name: "Thor", autonomous: true } });
    await nodesStore.getState().create("odin", { workspaceId: "w1", kind: "terminal", payload: { ...batman, name: "Odin" } });
    await nodesStore.getState().create("loki", { workspaceId: "w2", kind: "terminal", payload: { ...batman, name: "Loki", autonomous: true } });
    terminalStatusStore.getState().set("batman", { state: "running" });
    await show(decider);
    // It stands in Thor's group, as the Decider's home puts it: no worker of it (`@/canvas/groups` deciderIds).
    const group = { id: "g", name: "Asgard", x: 0, y: 0, width: 10, height: 10, group: { role: "general" as const, pantheon: "norse" }, memberIds: ["thor"], deciderIds: ["batman"] };
    await act(async () => canvasStore.setState({ frames: [group] }));
  }

  it("has its own still mark where a worker has its agent's mark and switch, its role beside its name, its model fixed, and no group role", async () => {
    await showDecider();
    expect(host.querySelector("[data-decider-mark]")).not.toBeNull();
    expect(host.querySelector('button[aria-label="Agent"]')).toBeNull();
    // Its name says its role: no tag that says it again.
    expect(host.querySelectorAll('[data-autonomy="decider"]')).toHaveLength(0);
    expect(host.querySelector("[data-model]")?.tagName).toBe("SPAN");
    expect(host.querySelector("[data-role]")).toBeNull();
  });

  it("tags its role beside its name once the user renamed it", async () => {
    await showDecider();
    await act(async () => nodesStore.getState().update("batman", { name: "Heimdall" }));
    expect(host.querySelectorAll('[data-autonomy="decider"]')).toHaveLength(1);
  });

  it("says whom it answers for in its foot, and has no worktree, router nor Link", async () => {
    await showDecider();
    expect(host.querySelector("[data-decider-for]")?.textContent).toBe("for Thor");
    expect(host.querySelector("[data-link-toggle]")).toBeNull();
    expect(host.querySelector("[data-foot-router]")).toBeNull();
    expect(host.querySelector("[data-worktree]")).toBeNull();
  });

  it("leaves a worker's header and foot as they were", async () => {
    await show();
    expect(host.querySelector("[data-decider-mark]")).toBeNull();
    expect(host.querySelector('button[aria-label="Agent"]')).not.toBeNull();
    expect(host.querySelector("[data-link-toggle]")).not.toBeNull();
    expect(host.querySelector("[data-foot-router]")).not.toBeNull();
  });
});

/** What a status line of Batman's Claude reported. */
const reported: SessionUsage = {
  sessionId: "s1",
  nodeId: "batman",
  model: null,
  effort: null,
  folder: null,
  costUsd: 0,
  apiMs: 0,
  wallMs: 0,
  linesAdded: 0,
  linesRemoved: 0,
  inputTokens: 0,
  outputTokens: 0,
  contextPercent: null,
  cache: null,
  at: 1,
};
