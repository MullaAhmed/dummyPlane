// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { canvasStore, EMPTY_VIEW } from "@/canvas/canvasStore";
import { requestUi } from "@/commands/uiRequests";
import { agentActivityStore } from "@/store/agentActivity";
import { toastError } from "@/lib/errorToast";
import { pausedStore } from "@/agents/broadcast";
import { setRemoteControlAll } from "@/agents/remoteControl";
import { menuLayoutStore } from "@/menus/menuLayout";
import { refusedStore } from "@/mission/land";
import { askLeftovers } from "@/mission/leftovers";
import { NEW_MISSION, type MissionState } from "@/mission/mission";
import type { FleetPayload, TerminalPayload } from "@/nodes/types";
import { nodesStore, sessionOf } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { markForAutostart, mountTerminal } from "../terminal/registry";
import { MISSING_GRACE_MS } from "../terminal/MissingNode";
import { FleetNode } from "./FleetNode";
import { fleetSession } from "../terminal/launch";
import { modelRouterStore } from "@/app/modelRouterSetting";

vi.mock("@excalidraw/excalidraw", () => ({}));
// The leftovers' question is the panel's; the menu only asks it.
vi.mock("@/mission/leftovers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/mission/leftovers")>()),
  askLeftovers: vi.fn(() => Promise.resolve({ text: "" })),
}));
vi.mock("@/agents/remoteControl", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agents/remoteControl")>()), setRemoteControlAll: vi.fn(() => Promise.resolve()) }));
vi.mock("@/lib/errorToast", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/errorToast")>()), toastError: vi.fn() }));
// The real pill, with its tint noted: both working tones draw the same dot, so only the prop tells the Fleet's CLI.
const pillSeen = vi.hoisted(() => ({ indigo: undefined as boolean | undefined }));
vi.mock("../terminal/StatusPill", async (importOriginal) => {
  const real = await importOriginal<typeof import("../terminal/StatusPill")>();
  return {
    StatusPill: (props: Parameters<typeof real.StatusPill>[0]) => {
      pillSeen.indigo = props.indigo;
      return real.StatusPill(props);
    },
  };
});
vi.mock("../terminal/registry", () => ({
  mountTerminal: vi.fn(),
  unmountTerminal: vi.fn(),
  layoutTerminal: vi.fn(),
  canvasMoved: vi.fn(),
  markForAutostart: vi.fn(),
  relaunchTerminal: vi.fn(),
  focusTerminal: vi.fn(),
}));
// happy-dom may lack it; the node observes its terminal's host.
globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  // The router as before Settings had one: only a switch set on routes. The global setting has its own tests.
  modelRouterStore.setState({ on: false, levels: {} });
});

it("opens its name editor on request (« Rename » of its radial menu)", async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "chef de backend" } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<FleetNode nodeId="chef" />));
  expect(host.querySelector("header input")).toBeNull();
  await act(async () => requestUi({ kind: "renameFleet", id: "chef" }));
  const field = host.querySelector<HTMLInputElement>("header input")!;
  expect(field.value).toBe("chef de backend");
  expect(document.activeElement).toBe(field);
  await act(async () => root.unmount());
  host.remove();
});

it("gives a fleet of before its Claude session as a chat that asks, and draws the chat in its body", async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("ancien", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef" } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<FleetNode nodeId="ancien" />));
  await vi.waitFor(() => expect(sessionOf(nodesStore.getState().nodes.ancien)).toBeDefined());
  const session = sessionOf(nodesStore.getState().nodes.ancien)!;
  expect(session).toMatchObject({ name: "Chef", agent: "claude", role: "orchestrator", engine: { mode: "asks" } });
  expect(session.sessionId).toBeUndefined();
  // The engine runs it at its first message: no process to start, no terminal to host.
  expect(markForAutostart).not.toHaveBeenCalledWith("ancien");
  expect(mountTerminal).not.toHaveBeenCalledWith("ancien", expect.anything(), expect.anything(), expect.anything());
  await vi.waitFor(() => expect(host.querySelector('[data-fleet-chat="ancien"]')).not.toBeNull());
  expect(host.querySelector('[data-mission="ancien"]')).not.toBeNull();
  await act(async () => root.unmount());
  host.remove();
});

it("keeps a Fleet whose session is a terminal on its terminal", async () => {
  mockIPC(() => undefined);
  const session = fleetSession("Chef", { cwd: "C:/code", shell: "default" });
  await nodesStore.getState().create("vieux", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", session } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<FleetNode nodeId="vieux" />));
  expect(mountTerminal).toHaveBeenCalledWith("vieux", expect.any(HTMLElement), session, 1);
  expect(host.querySelector('[data-fleet-chat="vieux"]')).toBeNull();
  // No message field of its own: the session's terminal is where it is written to, and the command bar. The goal field
  // of a Fleet with no goal (mission panel) is the one text area, and sends to that same terminal.
  expect([...host.querySelectorAll('[data-fleet="vieux"] textarea')].map((field) => field.getAttribute("aria-label"))).toEqual(["Goal"]);
  await act(async () => root.unmount());
  host.remove();
});

it("says what its session went without, while it runs", async () => {
  mockIPC(() => undefined);
  const session: TerminalPayload = { title: "Claude", name: "Chef", agent: "claude", cwd: "C:/example-project", shell: "default", command: "", role: "orchestrator", wentWithout: 'hook "PreToolUse" (may refuse a call)', withoutRefuses: true };
  await nodesStore.getState().create("sans", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", session } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<FleetNode nodeId="sans" />));
  expect(host.querySelector("[data-without]")).toBeNull();
  await act(async () => terminalStatusStore.getState().set("sans", { state: "running" }));
  expect(host.querySelector<HTMLElement>("[data-without]")!.dataset.without).toBe("refuses");
  await act(async () => root.unmount());
  host.remove();
});

it("does not flash « not found » while a copy's record is on its way", async () => {
  vi.useFakeTimers();
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<FleetNode nodeId="copie-fantome" />));
  expect(host.textContent).toBe("");
  await act(async () => void vi.advanceTimersByTime(MISSING_GRACE_MS + 1));
  expect(host.textContent).not.toBe("");
  vi.useRealTimers();
  await act(async () => root.unmount());
});

it("has no message field but its own chat's: its agents are written to from the command bar", async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef" } });
  canvasStore.setState({ nodeIds: ["chef"], frames: [], view: EMPTY_VIEW, links: {} });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<FleetNode nodeId="chef" />));
  expect(host.querySelector("[data-fleet-input], [data-message-line]")).toBeNull();
  // The field of its own chat, there while the engine starts too, and the goal field of the mission panel.
  expect([...host.querySelectorAll("textarea")].map((field) => field.getAttribute("aria-label"))).toEqual(["Message to Chef", "Goal"]);
  await act(async () => root.unmount());
  host.remove();
});

describe("its header, the same chrome as a terminal's", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(async () => {
    mockIPC(() => undefined);
    // A Fleet whose session runs in a terminal (one made before Fleets were chats): Remote Control is its own.
    await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", session: fleetSession("Chef", { cwd: "C:/code", shell: "default" }) } });
    canvasStore.setState({ nodeIds: ["chef"], frames: [], view: EMPTY_VIEW, links: {} });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<FleetNode nodeId="chef" />));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    document.body.innerHTML = "";
    terminalStatusStore.getState().remove("chef");
    canvasStore.setState({ nodeIds: [], frames: [], links: {} });
    clearMocks();
  });

  const nameOf = () => (nodesStore.getState().nodes.chef?.payload as { name: string }).name;
  const press = (target: Element, key: string) => target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  const typeInto = (field: HTMLInputElement, text: string) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  async function startRename() {
    const seen = vi.fn();
    host.addEventListener("keydown", seen);
    await act(async () => requestUi({ kind: "renameFleet", id: "chef" }));
    return { seen, field: host.querySelector<HTMLInputElement>("header input")! };
  }

  it("is built from the pieces a terminal's header is: its row, its name, its status, its menu, its Close", () => {
    const header = host.querySelector("header")!;
    expect(header.className).toContain("h-9");
    expect(header.className).toContain("bg-dp-terminal-head");
    expect(header.className).toContain("@container/head");
    expect(header.querySelector("span[title]")!.getAttribute("title")).toBe("Double-click to rename");
    expect(header.querySelector("[data-status]")).not.toBeNull();
    expect(header.querySelector('button[aria-label="Fleet menu"]')).not.toBeNull();
    expect(header.querySelector('button[aria-label="Close the fleet"]')).not.toBeNull();
  });

  it("says where its session stands in the words of an agent's status", async () => {
    const word = () => host.querySelector("header [data-status]")!.parentElement!.textContent;
    expect(word()).toBe("Stopped");
    await act(async () => terminalStatusStore.getState().set("chef", { state: "starting" }));
    expect(word()).toBe("Starting");
    await act(async () => terminalStatusStore.getState().set("chef", { state: "running" }));
    expect(word()).toBe("Starting");
    await act(async () => agentActivityStore.getState().apply({ nodeId: "chef", activity: "working", since: Date.now() }));
    expect(word()).toBe("Working");
    await act(async () => terminalStatusStore.getState().set("chef", { state: "error", message: "no tools", kind: "toolsUnavailable" }));
    expect(word()).toBe("Tools unavailable");
  });

  it("reads its open mission's word in its header, one state with the panel: the Fleet's own turn and a decision win, Ready is the resting word", async () => {
    const word = () => host.querySelector("header [data-status]")!.parentElement!.textContent;
    const dot = () => host.querySelector("header [data-status]")!.getAttribute("data-status");
    const mission = (patch: object) => act(async () => nodesStore.getState().update("chef", { mission: { ...NEW_MISSION, name: "Auth", project: "C:/p", worktree: "C:/w", members: [], ...patch } as never }));
    await act(async () => agentActivityStore.setState({ activities: {} }));
    await act(async () => terminalStatusStore.getState().set("chef", { state: "running" }));
    await act(async () => agentActivityStore.getState().apply({ nodeId: "chef", activity: "idle", since: 1 }));
    // No mission yet: the Fleet's own, the resting word.
    expect(word()).toBe("Ready");
    await mission({ state: "redaction" });
    expect(word()).toBe("Ready");
    await mission({ state: "lancement" });
    expect(word()).toBe("Forming the team…");
    await mission({ state: "en_cours" });
    expect([word(), dot()]).toEqual(["In progress", "working"]);
    await mission({ state: "terminee" });
    expect([word(), dot()]).toEqual(["Finished", "done"]);
    await mission({ state: "terminee", stopped: "user" });
    expect([word(), dot()]).toEqual(["Stopped", "stopped"]);
    // A night whose report shows says so, in the panel's own words: the time ran out, or it ended.
    await mission({ state: "en_cours", overnight: true, budgetMin: 60, startedAt: Date.now() - 120 * 60_000 });
    expect([word(), dot()]).toEqual(["Morning report", "working"]);
    await mission({ state: "terminee", overnight: true, budgetMin: 60, startedAt: 0, endedAt: 60_000 });
    expect([word(), dot()]).toEqual(["Morning report", "done"]);
    // A go-ahead that did not start it: the panel's word, the red square.
    await mission({ state: "plan", error: "no seat" });
    expect([word(), dot()]).toEqual(["Not launched", "error"]);
    // The Fleet's own turn, and a decision it waits on, are what it reads while they last.
    await mission({ state: "en_cours" });
    await act(async () => agentActivityStore.getState().apply({ nodeId: "chef", activity: "working", since: 2 }));
    expect(word()).toBe("Working");
    await act(async () => agentActivityStore.getState().apply({ nodeId: "chef", activity: "waiting", since: 3 }));
    expect(word()).toBe("Waiting");
    // A process that does not run says that, whatever the mission.
    await act(async () => terminalStatusStore.getState().set("chef", { state: "stopped" }));
    expect(word()).toBe("Stopped");
    await act(async () => agentActivityStore.setState({ activities: {} }));
  });

  it("says Not landed once a Land was refused, as its panel does, and the word comes back with the next question", async () => {
    const word = () => host.querySelector("header [data-status]")!.parentElement!.textContent;
    await act(async () => agentActivityStore.setState({ activities: {} }));
    await act(async () => terminalStatusStore.getState().set("chef", { state: "running" }));
    await act(async () => agentActivityStore.getState().apply({ nodeId: "chef", activity: "idle", since: 1 }));
    await act(async () => nodesStore.getState().update("chef", { mission: { ...NEW_MISSION, name: "Auth", state: "en_cours", project: "C:/p", worktree: "C:/w", members: [] } as never }));
    expect(word()).toBe("In progress");
    const request = { target: "main", branch: "b", tip: "t", commits: [], count: 1, fastForward: true, at: 1 };
    await act(async () => refusedStore.setState({ refused: { chef: { kind: "dirty", request, worktree: "C:/w", files: "a.ts" } } }));
    expect(word()).toBe("Not landed");
    const dot = () => host.querySelector("header [data-status]")!.getAttribute("data-status");
    expect(dot()).toBe("waiting");
    // A conflict, or git failing, did not go through: the panel's red square.
    await act(async () => refusedStore.setState({ refused: { chef: { kind: "conflict", request, worktree: "C:/w", files: "a.ts" } } }));
    expect([word(), dot()]).toEqual(["Not landed", "error"]);
    await act(async () => refusedStore.setState({ refused: {} }));
    expect(word()).toBe("In progress");
    await act(async () => agentActivityStore.setState({ activities: {} }));
  });

  const openMenu = () => act(async () => void host.querySelector<HTMLButtonElement>('button[aria-label="Fleet menu"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
  /** The open menu's rows in order, a separator as « — ». */
  const rows = () => [...document.querySelector('[role="menu"]')!.children].map((row) => (row.getAttribute("role") === "separator" ? "—" : row.textContent));
  const row = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="menu"] > *')].find((r) => r.textContent?.startsWith(label));
  const update = (patch: Partial<FleetPayload>) => act(async () => nodesStore.getState().update("chef", patch));
  const setMission = (state: MissionState) => update({ mission: { ...((nodesStore.getState().nodes.chef?.payload as FleetPayload).mission ?? NEW_MISSION), state } });
  /** The Fleet's CLI, the session it was given when shown. */
  const runOn = (agent: TerminalPayload["agent"], remoteControl?: true) => update({ session: { ...sessionOf(nodesStore.getState().nodes.chef)!, agent, remoteControl } });
  /** A terminal wired to the Fleet. */
  async function linkTerminal(id: string, agent: TerminalPayload["agent"], remoteControl?: true) {
    await nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { name: id, agent, ...(remoteControl ? { remoteControl } : {}) } as TerminalPayload });
    await act(async () => canvasStore.setState((s) => ({ links: { ...s.links, chef: { groupIds: [], nodeIds: [...(s.links.chef?.nodeIds ?? []), id] } } })));
  }
  const remoteButton = () => host.querySelector("header [data-remote]");

  it("opens its menu on « Fleet menu »: its name and notes, its team, Remote Control, then the rarer ones", async () => {
    await openMenu();
    expect(rows()).toEqual([
      // The mission's own actions come first: it is being set up, so the overnight run is there, and no board, Manager or Stop yet.
      "Overnight run…",
      "Loops…",
      "—",
      "Rename",
      "Quick note",
      "Copy link",
      "—",
      "Pause allno agent linked",
      "Resume allno agent linked",
      "Remote Control for the team",
      "—",
      "Clean up leftovers…",
    ]);
    // As wide as its longest row, never cut (audit 3 R-2): a width from content, between the old 224 px and the house's widest menu.
    const menu = document.querySelector<HTMLElement>("[data-slot=dropdown-menu-content]")!;
    expect(menu.className).toContain("w-max");
    expect(menu.className).toContain("max-w-72");
    expect(menu.className).not.toMatch(/(^|\s)w-56(\s|$)/);
  });

  describe("Rename", () => {
    /** Picks Rename and lets the frame pass in which the name field mounts, once the menu's focus trap has let go. */
    const pickRename = () =>
      act(async () => {
        row("Rename")!.click();
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });

    it("puts its name in edit mode, as the ring's Rename does, and the keyboard goes to the field, not back to « ⋯ »", async () => {
      await openMenu();
      expect(host.querySelector("header input")).toBeNull();
      await pickRename();
      const field = host.querySelector<HTMLInputElement>("header input")!;
      expect(field.value).toBe("Chef");
      expect(document.activeElement).toBe(field);
      await act(async () => void press(field, "Escape"));
      expect(host.querySelector("header input")).toBeNull();
      expect(nameOf()).toBe("Chef");
    });

    it("commits what is typed, as the ring's does", async () => {
      await openMenu();
      await pickRename();
      const field = host.querySelector<HTMLInputElement>("header input")!;
      typeInto(field, "Quartz");
      await act(async () => void press(field, "Enter"));
      expect(nameOf()).toBe("Quartz");
    });
  });

  describe("Pause all and Resume all", () => {
    it("are greyed by their ink, with the reason beside them, while no agent is linked", async () => {
      await openMenu();
      for (const label of ["Pause all", "Resume all"]) {
        const item = row(label)!;
        expect(item.hasAttribute("data-disabled")).toBe(true);
        expect(item.getAttribute("aria-disabled")).toBe("true");
        expect(item.className).toContain("text-dp-text-3");
        expect(item.className).toContain("data-disabled:opacity-100");
        expect(item.querySelector("[data-reason]")!.textContent).toBe("no agent linked");
      }
    });

    /** A linked agent whose process runs, at rest or at work. */
    async function runningAgent(id: string, activity: "idle" | "working") {
      await linkTerminal(id, "claude");
      await act(async () => terminalStatusStore.getState().set(id, { state: "running" }));
      await act(async () => agentActivityStore.getState().apply({ nodeId: id, activity, since: 1 }));
    }
    const reasonOf = (label: string) => row(label)!.querySelector("[data-reason]")?.textContent ?? null;
    afterEach(async () => {
      await act(async () => {
        terminalStatusStore.getState().remove("t1");
        agentActivityStore.setState({ activities: {} });
        pausedStore.setState({ pausedAt: {} });
      });
    });

    it("stay greyed, each with its reason, while the linked agents are all idle and none was paused (audit 3 R-5)", async () => {
      await runningAgent("t1", "idle");
      await openMenu();
      expect(row("Pause all")!.hasAttribute("data-disabled")).toBe(true);
      expect(reasonOf("Pause all")).toBe("no agent working");
      expect(row("Resume all")!.hasAttribute("data-disabled")).toBe(true);
      expect(reasonOf("Resume all")).toBe("no agent paused");
    });

    it("let Pause all act once a linked agent is at work, and Resume all once one that was paused rests", async () => {
      await runningAgent("t1", "working");
      await openMenu();
      expect(row("Pause all")!.textContent).toBe("Pause all");
      expect(row("Pause all")!.hasAttribute("data-disabled")).toBe(false);
      expect(reasonOf("Resume all")).toBe("no agent paused");
      await act(async () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
      await act(async () => agentActivityStore.getState().apply({ nodeId: "t1", activity: "idle", since: 2 }));
      await act(async () => pausedStore.getState().mark(["t1"], Date.now()));
      await openMenu();
      expect(row("Resume all")!.textContent).toBe("Resume all");
      expect(row("Resume all")!.hasAttribute("data-disabled")).toBe(false);
      expect(reasonOf("Pause all")).toBe("no agent working");
    });
  });

  describe("Remote Control, Claude Code's alone", () => {
    it("is on a Claude Fleet: the phone in its header and the team's row in its menu", async () => {
      expect(sessionOf(nodesStore.getState().nodes.chef)!.agent).toBe("claude");
      expect(remoteButton()).not.toBeNull();
      await openMenu();
      expect(rows()).toContain("Remote Control for the team");
    });

    it("is nowhere on a Codex Fleet: no phone, no row, even with a Claude agent linked", async () => {
      await runOn("codex");
      await linkTerminal("t1", "claude");
      expect(remoteButton()).toBeNull();
      await openMenu();
      const shown = rows();
      expect(shown.some((text) => text?.includes("Remote Control"))).toBe(false);
      expect(shown).toEqual(["Overnight run…", "Loops…", "—", "Rename", "Quick note", "Copy link", "—", "Pause allno agent working", "Resume allno agent paused", "—", "Clean up leftovers…"]);
    });

    /** The one checked row, and whether it is ticked. */
    const remote = () => document.querySelector<HTMLElement>('[data-command="fleet.remoteControl"]');
    const ticked = () => remote()!.getAttribute("aria-checked");

    it("is one checked row: ticked while the Fleet has it and no team is linked", async () => {
      await runOn("claude", true);
      await openMenu();
      expect(rows().filter((text) => text?.includes("Remote Control"))).toEqual(["Remote Control for the team"]);
      expect(ticked()).toBe("true");
    });

    it("is unticked while some of the team has it and some does not, and turns it on for all", async () => {
      await linkTerminal("t1", "claude");
      await runOn("claude", true);
      await openMenu();
      expect(ticked()).toBe("false");
      await act(async () => remote()!.click());
      expect(setRemoteControlAll).toHaveBeenLastCalledWith(["chef", "t1"], true);
    });

    it("is ticked once the Fleet and every linked Claude agent have it, counts no agent of another CLI, and turns it off for all", async () => {
      await linkTerminal("t1", "claude", true);
      await linkTerminal("t2", "codex");
      await runOn("claude", true);
      await openMenu();
      expect(ticked()).toBe("true");
      await act(async () => remote()!.click());
      expect(setRemoteControlAll).toHaveBeenLastCalledWith(["chef", "t1", "t2"], false);
    });

    it("is unticked when only a linked Claude agent has it", async () => {
      await linkTerminal("t1", "claude", true);
      await openMenu();
      expect(ticked()).toBe("false");
    });
  });

  it("follows the person's layout: a hidden row is gone and a pinned one comes first", async () => {
    menuLayoutStore.setState({ layouts: { "menu.fleet": { pinned: ["fleet.loops"], order: [], hidden: ["fleet.copyLink", "fleet.note", "fleet.overnight"] } } });
    try {
      await openMenu();
      expect(rows()).toEqual(["Loops…", "—", "Rename", "—", "Pause allno agent linked", "Resume allno agent linked", "Remote Control for the team", "—", "Clean up leftovers…"]);
    } finally {
      menuLayoutStore.setState({ layouts: {} });
    }
  });

  describe("Clean up leftovers…", () => {
    beforeEach(() => {
      vi.mocked(askLeftovers).mockClear();
      vi.mocked(toastError).mockClear();
    });

    it("asks the question of the panel's foot, for this Fleet", async () => {
      await openMenu();
      await act(async () => row("Clean up leftovers…")!.click());
      expect(askLeftovers).toHaveBeenCalledWith("chef");
      expect(toastError).not.toHaveBeenCalled();
    });

    it("says so when the question was refused", async () => {
      vi.mocked(askLeftovers).mockResolvedValueOnce({ text: "git said no", refused: true, why: { error: "git said no" } });
      await openMenu();
      await act(async () => row("Clean up leftovers…")!.click());
      expect(toastError).toHaveBeenCalledWith("Could not clean up the leftovers", { error: "git said no" });
    });

    it.each<MissionState>(["redaction", "plan", "en_cours", "terminee"])("is there while the mission is %s", async (state) => {
      await setMission(state);
      await openMenu();
      expect(rows()).toContain("Clean up leftovers…");
    });

    it("is not there while the team forms, and no separator is left hanging at the menu's end", async () => {
      await setMission("lancement");
      await openMenu();
      const shown = rows();
      expect(shown).not.toContain("Clean up leftovers…");
      // Remote Control for the team, a Claude Fleet's last row: nothing hangs after it.
      expect(shown[shown.length - 1]).not.toBe("—");
      expect(shown[shown.length - 1]).toContain("Remote Control");
    });

    it("comes back with « Leave the group » last, in the foot the two share", async () => {
      await setMission("lancement");
      await act(async () =>
        canvasStore.setState({
          api: { getSceneElements: () => [{ id: "chef", frameId: "g1" }] } as never,
          frames: [{ id: "g1", name: "Serveurs", x: 0, y: 0, width: 10, height: 10, group: { role: "backend", pantheon: "egypt" }, memberIds: [] }],
        }),
      );
      try {
        await openMenu();
        expect(rows().slice(-2)).toEqual(["—", "Leave the group"]);
        await setMission("en_cours");
        expect(rows().slice(-3)).toEqual(["—", "Clean up leftovers…", "Leave the group"]);
      } finally {
        canvasStore.setState({ api: null });
      }
    });
  });

  it("tints its status pill by the Fleet's own CLI, not Claude's", async () => {
    expect(pillSeen.indigo).toBe(false);
    await runOn("codex");
    expect(pillSeen.indigo).toBe(true);
    await runOn("claude");
    expect(pillSeen.indigo).toBe(false);
  });

  it("copies its dummyplane:// link from its menu, as it is stored (orchestrator), which read_node reads", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const menu = host.querySelector<HTMLButtonElement>('button[aria-label="Fleet menu"]')!;
    await act(async () => menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    const entry = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === "Copy link")!;
    await act(async () => entry.click());
    expect(writeText).toHaveBeenCalledWith("dummyplane://orchestrator/chef");
  });

  it("offers « Leave the group » once it is dragged into a group's frame", async () => {
    await act(async () =>
      canvasStore.setState({
        api: { getSceneElements: () => [{ id: "chef", frameId: "g1" }] } as never,
        frames: [{ id: "g1", name: "Serveurs", x: 0, y: 0, width: 10, height: 10, group: { role: "backend", pantheon: "egypt" }, memberIds: [] }],
      }),
    );
    try {
      const menu = host.querySelector<HTMLButtonElement>('button[aria-label="Fleet menu"]')!;
      await act(async () => menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
      const items = [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent);
      expect(items[items.length - 1]).toBe("Leave the group");
    } finally {
      canvasStore.setState({ api: null });
    }
  });

  it("renames on Enter, as a terminal does; an empty name falls back to « Fleet »", async () => {
    const { seen, field } = await startRename();
    expect(document.activeElement).toBe(field);
    typeInto(field, " Quartz ");
    await act(async () => void press(field, "Enter"));
    expect(host.querySelector("header input")).toBeNull();
    expect(nameOf()).toBe("Quartz");
    const again = (await startRename()).field;
    typeInto(again, "  ");
    await act(async () => void press(again, "Enter"));
    expect(nameOf()).toBe("Fleet");
    expect(seen).not.toHaveBeenCalled();
  });

  describe("its model router, one labelled row in the mission panel", () => {
    const missionRouter = () => (nodesStore.getState().nodes.chef?.payload as FleetPayload).mission?.router;

    it("is in neither the header nor the ⋯ menu: one switch is one control, not a second and a third", async () => {
      expect(host.querySelector('[data-fleet] > header [aria-label="Model router"]')).toBeNull();
      expect(host.querySelector("[data-router]")).toBeNull();
      await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Fleet menu"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
      // The Remote Control row is the one checked row: no switch for the router beside it.
      expect([...document.querySelectorAll('[role="menuitemcheckbox"]')].map((item) => item.textContent)).toEqual(["Remote Control for the team"]);
      expect([...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)).not.toContain("Model router: follow Settings");
    });

    it("is the panel's row, which writes the mission's router and goes back to following Settings", async () => {
      const row = () => host.querySelector<HTMLButtonElement>('[data-mission] [aria-label="Model router"]')!;
      expect(row().getAttribute("aria-checked")).toBe("false");
      await act(async () => row().click());
      expect(missionRouter()).toBe(true);
      expect(row().getAttribute("aria-checked")).toBe("true");
      await act(async () => [...host.querySelectorAll<HTMLButtonElement>("[data-mission] button")].find((b) => b.textContent === "Follow Settings")!.click());
      expect(missionRouter()).toBeUndefined();
    });
  });

  it("cancels a rename on Escape and keeps Backspace and Delete from the canvas", async () => {
    const { seen, field } = await startRename();
    for (const key of ["Backspace", "Delete"]) await act(async () => void press(field, key));
    typeInto(field, "Quartz");
    await act(async () => void press(field, "Escape"));
    expect(host.querySelector("header input")).toBeNull();
    expect(nameOf()).toBe("Chef");
    expect(seen).not.toHaveBeenCalled();
  });
});
