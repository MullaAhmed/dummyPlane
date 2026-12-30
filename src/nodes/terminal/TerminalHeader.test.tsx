// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { requestUi } from "@/commands/uiRequests";
import { remoteStore } from "@/agents/remoteControl";
import { canvasStore } from "@/canvas/canvasStore";
import { leaveGroup } from "@/agents/groups";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import type { TerminalPayload } from "@/nodes/types";
import { quickNote } from "@/nodes/note/quickNote";
import { relaunchTerminal, stopTerminal } from "./registry";
import { TerminalHeader } from "./TerminalHeader";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { tabTo } from "@/components/ui/tabTo";
import { menuLayoutStore } from "@/menus/menuLayout";

// The model router switch reads the mission store, which reaches the canvas.
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("./registry", () => ({ relaunchTerminal: vi.fn(), stopTerminal: vi.fn(), terminalText: vi.fn(() => "") }));
vi.mock("@/agents/groups", () => ({ leaveGroup: vi.fn() }));
// "Quick note": the note's text, given the keyboard once it mounts, after the menu has gone (addNote, focusNote).
vi.mock("@/nodes/note/quickNote", () => ({
  quickNote: vi.fn(async () => {
    const field = document.createElement("textarea");
    field.dataset.newNote = "";
    document.body.append(field);
    setTimeout(() => field.focus(), 100);
    return "n1";
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  vi.clearAllMocks();
  clearMocks();
  document.body.innerHTML = "";
});

const claude = { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "", sessionId: "s-batman" } as const;

async function mount(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return { host, root, unmount: () => act(async () => root.unmount()) };
}

/** Opens the header's "⋯" the way the keyboard does; the entries of its menu, in order. */
async function openMore(host: HTMLElement) {
  const more = host.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!;
  await act(async () => more.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
  return () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
}

const textOf = (items: HTMLElement[]) => items.map((item) => item.textContent);

/** The terminal in the store, as the app has it: the menu's rows are the registry's commands, which read it there. */
async function seed(payload: object = claude, state: "running" | "stopped" = "stopped") {
  mockIPC(() => undefined);
  await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: { ...claude, ...payload } as TerminalPayload });
  terminalStatusStore.getState().set("batman", state === "running" ? { state: "running" } : { state: "stopped" });
}

beforeEach(() => {
  // The router as before Settings had one: only a switch set on routes. The global setting has its own tests.
  modelRouterStore.setState({ on: false, levels: {} });
  // A switch a test set stays with its node: each test starts with none.
  nodesStore.setState({ nodes: {} });
});

it("opens its name editor on request, with the keyboard (« Rename » of the palette)", async () => {
  const view = await mount(<TerminalHeader nodeId="batman" payload={claude} status={{ state: "stopped" }} />);
  expect(view.host.querySelector("input")).toBeNull();
  await act(async () => requestUi({ kind: "renameTerminal", id: "cyborg" }));
  expect(view.host.querySelector("input")).toBeNull();
  await act(async () => requestUi({ kind: "renameTerminal", id: "batman" }));
  const field = view.host.querySelector("input")!;
  expect(field.value).toBe("Batman");
  expect(document.activeElement).toBe(field);
  await view.unmount();
});

/** Types into a React-controlled field the way the browser does. */
function type(field: HTMLInputElement, text: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

const press = (target: Element, key: string) => target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

async function rename() {
  mockIPC(() => undefined);
  await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: { ...claude } });
  const canvas = vi.fn();
  const view = await mount(<TerminalHeader nodeId="batman" payload={claude} status={{ state: "stopped" }} />);
  // What Excalidraw hears, on its container above the node: no key of the field may get there.
  view.host.addEventListener("keydown", canvas);
  await act(async () => requestUi({ kind: "renameTerminal", id: "batman" }));
  return { ...view, canvas, field: view.host.querySelector("input")! };
}

const nameOf = () => (nodesStore.getState().nodes.batman?.payload as { name: string }).name;

it("renames on Enter, trimmed, and keeps its keys from the canvas: Backspace there would delete the node", async () => {
  const { field, canvas, host, unmount } = await rename();
  for (const key of ["a", "Backspace", "Delete"]) await act(async () => void press(field, key));
  type(field, "  Cyborg ");
  await act(async () => void press(field, "Enter"));
  expect(canvas).not.toHaveBeenCalled();
  expect(host.querySelector("input")).toBeNull();
  expect(nameOf()).toBe("Cyborg");
  await unmount();
});

it("cancels a rename on Escape: the name stays, and Escape does not reach the canvas, which would deactivate the node", async () => {
  const { field, canvas, host, unmount } = await rename();
  type(field, "Cyborg");
  await act(async () => void press(field, "Escape"));
  expect(canvas).not.toHaveBeenCalled();
  expect(host.querySelector("input")).toBeNull();
  expect(nameOf()).toBe("Batman");
  await unmount();
});

it("keeps the name when the field is left empty or unchanged", async () => {
  const { field, host, unmount } = await rename();
  type(field, "   ");
  await act(async () => void press(field, "Enter"));
  expect(host.querySelector("input")).toBeNull();
  expect(nameOf()).toBe("Batman");
  await unmount();
});

it("shows Remote Control on a Claude session only, as dummyPlane knows it", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const phone = () => host.querySelector("[data-remote]");
  await act(async () => root.render(<TerminalHeader nodeId="batman" payload={{ ...claude, agent: "shell" }} status={{ state: "running" }} />));
  expect(phone()).toBeNull();
  await act(async () => root.render(<TerminalHeader nodeId="batman" payload={claude} status={{ state: "running" }} />));
  expect(phone()?.getAttribute("data-remote")).toBe("off");
  await act(async () => root.render(<TerminalHeader nodeId="batman" payload={{ ...claude, remoteControl: true }} status={{ state: "stopped" }} />));
  expect(phone()?.getAttribute("aria-label")).toBe("Remote Control at next start");
  await act(async () => remoteStore.getState().set("batman", { state: "on", url: "https://claude.ai/code/session_1" }));
  expect(phone()?.getAttribute("aria-label")).toBe("Remote Control on");
  await act(async () => root.unmount());
  host.remove();
});

it("shows the model a mission's router gave the agent, which outlives the mission otherwise unseen", async () => {
  const view = await mount(<TerminalHeader nodeId="batman" payload={claude} status={{ state: "running" }} />);
  expect(view.host.querySelector("[data-model]")).toBeNull();
  await act(async () => view.root.render(<TerminalHeader nodeId="batman" payload={{ ...claude, model: "claude-haiku-5-5" }} status={{ state: "running" }} />));
  expect(view.host.querySelector("[data-model]")?.textContent).toBe("Haiku 5.5");
  await view.unmount();
});

it("names the model in its menu too, and clears it there: a narrow header hides the chip", async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: { ...claude, model: "claude-haiku-5-5" } });
  const view = await mount(<TerminalHeader nodeId="batman" payload={{ ...claude, model: "claude-haiku-5-5" }} status={{ state: "stopped" }} />);
  const items = await openMore(view.host);
  expect(document.querySelector('[role="menu"]')!.textContent).toContain("Model chosen by the router: Haiku 5.5");
  const clear = items().find((item) => item.textContent === "Default model at next start")!;
  await act(async () => clear.click());
  expect((nodesStore.getState().nodes.batman?.payload as { model?: string }).model).toBeUndefined();
  await view.unmount();
});

describe("the model router's switch", () => {
  const shown = (payload: object) => <TerminalHeader nodeId="batman" payload={{ ...claude, ...payload } as TerminalPayload} status={{ state: "running" }} />;
  const payloadOf = () => nodesStore.getState().nodes.batman?.payload as TerminalPayload;
  const follow = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent?.includes("ollow "));
  const OTHERS = [{}, { agent: "codex" }, { agent: "shell" }, { agent: "gemini" }, { agent: "custom" }, { role: "manager", fleet: "chef" }];

  it("is not in the header: an agent's is in its foot, beside Link (AgentFoot.test), once", async () => {
    const view = await mount(shown({}));
    for (const payload of OTHERS) {
      await act(async () => view.root.render(shown(payload)));
      expect(view.host.querySelector('button[aria-label="Model router"]'), JSON.stringify(payload)).toBeNull();
      expect(view.host.querySelector("[data-router]"), JSON.stringify(payload)).toBeNull();
    }
    await view.unmount();
  });

  it("has no second switch in its ⋯ menu, on any terminal, whatever is stored: the foot's is the one", async () => {
    mockIPC(() => undefined);
    for (const payload of OTHERS) {
      await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: { ...claude, ...payload, router: true } as TerminalPayload });
      const view = await mount(shown(payload));
      await openMore(view.host);
      expect(document.querySelector('[role="menuitemcheckbox"]'), JSON.stringify(payload)).toBeNull();
      await view.unmount();
    }
  });

  it("offers no way back where it has nothing to route (a CLI without dummyPlane's tools, a Manager), however the switch is stored", async () => {
    mockIPC(() => undefined);
    modelRouterStore.setState({ on: true });
    for (const payload of [{ agent: "gemini" }, { agent: "qwen" }, { agent: "shell" }, { agent: "custom" }, { role: "manager", fleet: "chef" }]) {
      await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: { ...claude, ...payload, router: true } as TerminalPayload });
      const view = await mount(shown(payload));
      await openMore(view.host);
      expect(follow(), JSON.stringify(payload)).toBeUndefined();
      await view.unmount();
    }
  });

  it("offers Follow Settings in its ⋯ menu only while its switch is set, and that unsets it", async () => {
    mockIPC(() => undefined);
    await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: claude });
    const view = await mount(shown({}));
    await openMore(view.host);
    expect(follow()).toBeUndefined();
    // No separator hangs before a row that is not there.
    const labels = () => [...document.querySelector('[role="menu"]')!.children].map((row) => (row.getAttribute("role") === "separator" ? "—" : row.textContent));
    expect(labels().some((label, i) => label === "—" && labels()[i + 1] === "—")).toBe(false);
    // The menu is open still: the row comes as the switch is set.
    await act(async () => nodesStore.getState().update("batman", { router: true }));
    expect(follow()?.textContent).toBe("Model router: follow Settings");
    await act(async () => follow()!.click());
    expect(payloadOf().router).toBeUndefined();
    await view.unmount();
  });

  it("offers Follow the switch above for a sub-agent whose spawner's switch is set", async () => {
    mockIPC(() => undefined);
    await nodesStore.getState().create("pam", { workspaceId: "w1", kind: "terminal", payload: { ...claude, name: "Pam", router: false } });
    await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: { ...claude, spawnedBy: "pam", router: true } });
    const view = await mount(shown({}));
    await openMore(view.host);
    await act(async () => follow()!.click());
    expect(payloadOf().router).toBeUndefined();
    // It follows Pam's off now: nothing left to follow.
    await openMore(view.host);
    expect(follow()).toBeUndefined();
    await view.unmount();
  });
});

it("keeps the essentials on its row and the rest behind « ⋯ »: Review, Restart, Minimize and Duplicate are menu entries", async () => {
  const onDuplicate = vi.fn();
  const onClose = vi.fn();
  await seed(claude, "running");
  const view = await mount(<TerminalHeader nodeId="batman" payload={claude} status={{ state: "running" }} onDuplicate={onDuplicate} onClose={onClose} />);
  const labels = [...view.host.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));
  // The agent, Remote Control, Edit (its panel, beside the node), the menu, Close: no more. The model router is in the foot, beside Link.
  // Chat | Terminal: a Claude agent with a conversation has both views (decision of 2026-12-22).
  expect(labels).toEqual(["Agent", expect.stringContaining("Remote Control"), "Chat", "Terminal", expect.stringMatching(/^Edit /), "More actions", "Close"]);
  const items = await openMore(view.host);
  expect(textOf(items())).toEqual(["Review changes", "Quick note", "Minimize", "Duplicate", "Copy link", "Resume the conversation", "New conversation", "Latest in the folder", "Chat view", "Stop the process"]);
  await act(async () => items()[3]!.click());
  expect(onDuplicate).toHaveBeenCalledOnce();
  await act(async () => view.host.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
  expect(onClose).toHaveBeenCalledOnce();
  await view.unmount();
});

it("holds its restart entries back while the terminal is being started again, and stores no new conversation for nothing (review 12 Nov)", async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: { ...claude, sessionId: "s-old" } });
  terminalStatusStore.getState().restart("batman", 1);
  try {
    const view = await mount(<TerminalHeader nodeId="batman" payload={{ ...claude, sessionId: "s-old" }} status={{ state: "exited", code: 0 }} />);
    const items = await openMore(view.host);
    // Greyed, each says why beside its name.
    const restarts = items().filter((item) => ["Resume the conversation", "New conversation", "Latest in the folder"].some((label) => item.textContent === `${label}a restart is under way`));
    expect(restarts.map((item) => item.getAttribute("aria-disabled"))).toEqual(["true", "true", "true"]);
    for (const item of restarts) await act(async () => item.click());
    expect(relaunchTerminal).not.toHaveBeenCalled();
    expect((nodesStore.getState().nodes.batman?.payload as { sessionId?: string }).sessionId).toBe("s-old");
    // Once it is up, they are offered again.
    await act(async () => terminalStatusStore.getState().restart("batman", -1));
    const again = items().find((item) => item.textContent === "Resume the conversation")!;
    expect(again.getAttribute("aria-disabled")).toBeNull();
    await act(async () => again.click());
    expect(relaunchTerminal).toHaveBeenCalledWith("batman", expect.objectContaining({ sessionId: "s-old" }), "resume");
    await view.unmount();
  } finally {
    terminalStatusStore.setState({ restarts: {} });
  }
});

it("offers « Leave the group » in its menu when it stands in a group, and takes it out of the group", async () => {
  canvasStore.setState({ frames: [{ id: "g1", name: "Serveurs", x: 0, y: 0, width: 10, height: 10, group: { role: "backend", pantheon: "egypt" }, memberIds: ["batman"] }] });
  try {
    await seed({ agent: "shell" });
    const view = await mount(<TerminalHeader nodeId="batman" payload={{ ...claude, agent: "shell" }} status={{ state: "stopped" }} />);
    const items = await openMore(view.host);
    expect(textOf(items())).toEqual(["Review changes", "Quick note", "Minimize", "Copy link", "Leave the group", "Restart"]);
    await act(async () => items()[4]!.click());
    await vi.waitFor(() => expect(leaveGroup).toHaveBeenCalledWith("batman"));
    await view.unmount();
  } finally {
    canvasStore.setState({ frames: [] });
  }
});

it("restarts a Claude session three ways, and stops the process, from its menu", async () => {
  mockIPC(() => undefined);
  await seed(claude, "running");
  const view = await mount(<TerminalHeader nodeId="batman" payload={claude} status={{ state: "running" }} />);
  const pick = async (text: string) => {
    const items = await openMore(view.host);
    await act(async () => items().find((item) => item.textContent === text)!.click());
  };
  await pick("Resume the conversation");
  expect(relaunchTerminal).toHaveBeenLastCalledWith("batman", claude, "resume");
  await pick("Latest in the folder");
  expect(relaunchTerminal).toHaveBeenLastCalledWith("batman", claude, "continue");
  await pick("New conversation");
  expect(relaunchTerminal).toHaveBeenLastCalledWith("batman", expect.objectContaining({ agent: "claude", sessionId: expect.any(String) }), "new");
  await pick("Stop the process");
  expect(stopTerminal).toHaveBeenCalledWith("batman");
  await view.unmount();
});

it("restarts any other agent with one entry, and offers no Stop once nothing runs", async () => {
  await seed({ agent: "shell" });
  const view = await mount(<TerminalHeader nodeId="batman" payload={{ ...claude, agent: "shell" }} status={{ state: "stopped" }} />);
  const items = await openMore(view.host);
  expect(textOf(items())).toEqual(["Review changes", "Quick note", "Minimize", "Copy link", "Restart"]);
  await act(async () => items()[4]!.click());
  expect(relaunchTerminal).toHaveBeenCalledWith("batman", expect.objectContaining({ agent: "shell" }), "new");
  await view.unmount();
});

describe("the restart rows follow the capability table", () => {
  const rowsOf = async (payload: object, id?: string) => {
    await seed({ ...payload, ...(id ? { sessionId: id } : {}) });
    const view = await mount(<TerminalHeader nodeId="batman" payload={{ ...claude, ...payload, ...(id ? { sessionId: id } : {}) } as TerminalPayload} status={{ state: "stopped" }} />);
    const items = await openMore(view.host);
    const labels = textOf(items()).slice(textOf(items()).indexOf("Copy link") + 1);
    await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    // A pick closes the menu: each opens it again.
    const pick = async (label: string) => {
      const rows = await openMore(view.host);
      await act(async () => rows().find((item) => item.textContent === label)!.click());
    };
    return { view, pick, labels };
  };

  it("gives Gemini and Grok Build the three ways, on the conversation id dummyPlane gave them", async () => {
    for (const agent of ["gemini", "grok"] as const) {
      const { view, pick, labels } = await rowsOf({ agent }, "s-held");
      expect(labels, agent).toEqual(["Resume the conversation", "New conversation", "Latest in the folder"]);
      await pick("Resume the conversation");
      expect(relaunchTerminal, agent).toHaveBeenLastCalledWith("batman", expect.objectContaining({ agent, sessionId: "s-held" }), "resume");
      await pick("Latest in the folder");
      expect(relaunchTerminal, agent).toHaveBeenLastCalledWith("batman", expect.objectContaining({ agent }), "continue");
      await view.unmount();
      document.body.innerHTML = "";
    }
  });

  it("gives a node saved before conversation ids one Restart: there is no conversation to take up, and Resume would name one the CLI never saw", async () => {
    for (const agent of ["claude", "gemini", "grok"] as const) {
      const { view, labels } = await rowsOf({ agent, sessionId: undefined });
      expect(labels, agent).toEqual(["Restart"]);
      await view.unmount();
      document.body.innerHTML = "";
    }
  });

  it("gives Codex Resume and New once it has saved its conversation, and no Latest: its continue is not built", async () => {
    const { view, pick, labels } = await rowsOf({ agent: "codex" }, "thread-1");
    expect(labels).toEqual(["Resume the conversation", "New conversation"]);
    await pick("Resume the conversation");
    expect(relaunchTerminal).toHaveBeenLastCalledWith("batman", expect.objectContaining({ agent: "codex", sessionId: "thread-1" }), "resume");
    await pick("New conversation");
    const [, started, mode] = vi.mocked(relaunchTerminal).mock.lastCall!;
    expect(mode).toBe("new");
    // A new Codex conversation names its own once it has saved it: none is held meanwhile.
    expect((started as TerminalPayload).sessionId).toBeUndefined();
    await view.unmount();
  });

  it("gives Codex one Restart before it has an id to resume, which starts anew", async () => {
    const { view, pick, labels } = await rowsOf({ agent: "codex", sessionId: undefined });
    expect(labels).toEqual(["Restart"]);
    await pick("Restart");
    expect(relaunchTerminal).toHaveBeenLastCalledWith("batman", expect.objectContaining({ agent: "codex" }), "new");
    await view.unmount();
  });

  it("gives a CLI that cannot resume yet, or never, one Restart", async () => {
    for (const agent of ["qwen", "cursor", "opencode", "aider", "ollama"] as const) {
      const { view, labels } = await rowsOf({ agent }, "s-held");
      expect(labels, agent).toEqual(["Restart"]);
      await view.unmount();
      document.body.innerHTML = "";
    }
  });
});

it("gives way to its name on a narrow node: the chips hide below 28rem, the status word goes to the screen readers below 20rem", async () => {
  const view = await mount(
    <TerminalHeader nodeId="batman" payload={{ ...claude, agent: "shell", model: "claude-haiku-5-5" }} status={{ state: "stopped" }} />,
  );
  const header = view.host.querySelector("header")!;
  // Its own container: the node's width decides, not the window's.
  expect(header.className).toContain("@container/head");
  const chips = view.host.querySelector("[data-model]")!.parentElement!;
  expect(chips.className).toMatch(/\bhidden\b/);
  expect(chips.className).toContain("@md/head:flex");
  const word = view.host.querySelector("[data-status]")!.nextElementSibling!;
  expect(word.textContent).toBe("Stopped");
  expect(word.className).toContain("@max-xs/head:sr-only");
  // The name is the one thing that shrinks.
  const name = view.host.querySelector("header > span[title]")!;
  expect(name.className).toContain("min-w-0");
  expect(name.className).toContain("truncate");
  expect(view.host.querySelector("header > div")!.className).toContain("shrink-0");
  await view.unmount();
});

it("names its menu « More actions », with the same tooltip as the header's other buttons, never over its menu nor when the menu hands the focus back", async () => {
  const view = await mount(<TerminalHeader nodeId="batman" payload={claude} status={{ state: "running" }} />);
  const more = view.host.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!;
  // No native title: the system's own tooltip would show beside the app's.
  expect(more.hasAttribute("title")).toBe(false);
  const tooltip = () => document.querySelector('[role="tooltip"]')?.textContent ?? null;
  const later = () => act(async () => new Promise((resolve) => setTimeout(resolve, 450)));
  await act(async () => tabTo(more));
  await later();
  expect(tooltip()).toBe("More actions");
  // The menu opens: the tooltip goes.
  await act(async () => more.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
  expect(document.querySelector('[role="menu"]')).not.toBeNull();
  expect(tooltip()).toBeNull();
  // Escape closes it and gives the focus back to the button: still no tooltip.
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  await later();
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(tooltip()).toBeNull();
  await view.unmount();
});

it("says beside a sub-agent's name what it was asked, legibly, its task in a tooltip the keyboard reaches", async () => {
  const task = "You are fixing the header of a spawned terminal. The line under the name must be readable.\n\n## Setup\n- run `pnpm i`";
  const robin = { ...claude, name: "Robin", title: "Header fix", spawnedBy: "batman", task };
  const view = await mount(<TerminalHeader nodeId="robin" payload={robin} status={{ state: "running" }} />);
  const header = view.host.querySelector("header")!;
  const stack = header.querySelector("[data-node-title]")!;
  // One line in the 36px row (two were cut on a zoomed-out canvas, whose chrome is larger); the task gives way before the
  // name, and both before the header's end.
  expect(stack.className).toContain("min-w-0");
  expect(stack.className).not.toContain("flex-col");
  expect(stack.firstElementChild!.textContent).toBe("Robin");
  const line = stack.querySelector<HTMLButtonElement>("[data-task-line]")!;
  expect(line.tagName).toBe("BUTTON");
  expect(line.textContent).toBe("Header fix");
  // The secondary text role (4.5:1 or more on the head in every palette), 12px, one line with an ellipsis, no opacity.
  expect(line.className).toContain("text-dp-text-2");
  expect(line.className).toContain("dp-chrome-text");
  expect(line.className).toContain("truncate");
  expect(line.className).not.toMatch(/opacity/);
  // Its tooltip says the title: no native one beside it.
  expect(header.hasAttribute("title")).toBe(false);
  await act(async () => tabTo(line));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 450)));
  const tip = document.querySelector('[role="tooltip"]')?.textContent ?? "";
  expect(tip).toContain("Header fix");
  expect(tip).toContain("The line under the name must be readable.");
  expect(tip).not.toContain("pnpm");
  await view.unmount();
});

it("says the card a sub-agent carries in place of its task's line, until the card is let go", async () => {
  const board = { title: "Fixes", columns: [{ id: "doing", title: "In progress", cardIds: ["c1"] }], cards: { c1: { id: "c1", title: "Groups never overlap", notes: "", priority: "none" } } };
  nodesStore.setState((s) => ({ nodes: { ...s.nodes, board: { workspaceId: "w", kind: "kanban", payload: board as never } } }));
  const robin = { ...claude, name: "Robin", title: "Header fix", spawnedBy: "batman", task: "Fix the header" };
  const line = (view: { host: HTMLElement }) => view.host.querySelector("[data-task-line]")?.textContent;
  const carrying = await mount(<TerminalHeader nodeId="robin" payload={{ ...robin, forCards: [{ board: "board", card: "c0" }, { board: "board", card: "c1" }] }} status={{ state: "running" }} />);
  expect(line(carrying)).toBe("Card: Groups never overlap");
  await carrying.unmount();
  // A card deleted since, and one let go with a done report: what it was asked.
  for (const forCards of [[{ board: "board", card: "gone" }], [{ board: "board", card: "c1", settled: true as const }], undefined]) {
    const view = await mount(<TerminalHeader nodeId="robin" payload={{ ...robin, forCards }} status={{ state: "running" }} />);
    expect(line(view)).toBe("Header fix");
    await view.unmount();
  }
});

it("keeps the row to the name field while it is renamed, and to the name for a terminal nobody spawned", async () => {
  const robin = { ...claude, name: "Robin", title: "Header fix", spawnedBy: "batman", task: "Fix the header" };
  const view = await mount(<TerminalHeader nodeId="robin" payload={robin} status={{ state: "running" }} />);
  await act(async () => requestUi({ kind: "renameTerminal", id: "robin" }));
  expect(view.host.querySelector("input")).not.toBeNull();
  expect(view.host.querySelector("[data-task-line]")).toBeNull();
  await view.unmount();
  const plain = await mount(<TerminalHeader nodeId="batman" payload={claude} status={{ state: "running" }} />);
  expect(plain.host.querySelector("[data-task-line]")).toBeNull();
  await plain.unmount();
});

it("shows its group's role as a named bar of the role's colour, never a second dot; nothing outside a group (P2 #56)", async () => {
  const solidDots = (host: HTMLElement) => [...host.querySelectorAll("header span")].filter((span) => span.className.includes("rounded-full") && !span.hasAttribute("data-status"));
  // In no group: no grey dot beside the agent any more.
  const loose = await mount(<TerminalHeader nodeId="batman" payload={claude} status={{ state: "running" }} />);
  expect(loose.host.querySelector("[data-role]")).toBeNull();
  expect(solidDots(loose.host)).toEqual([]);
  await loose.unmount();
  const group = { id: "g1", name: "Avengers", x: 0, y: 0, width: 100, height: 100, group: { role: "frontend", pantheon: "marvel" }, memberIds: ["batman"] };
  canvasStore.setState({ frames: [group] as never });
  try {
    const view = await mount(<TerminalHeader nodeId="batman" payload={claude} status={{ state: "running" }} />);
    const mark = view.host.querySelector<HTMLElement>("[data-role='frontend']")!;
    // Named, not by colour alone, and not a dot: the status dot is the only one in the header.
    expect(mark.getAttribute("role")).toBe("img");
    expect(mark.getAttribute("aria-label")).toBe("Frontend");
    const bar = mark.firstElementChild as HTMLElement;
    expect(bar.className).toContain("w-0.5");
    expect(bar.className).not.toContain("rounded-full");
    expect(bar.style.backgroundColor).not.toBe("");
    expect(solidDots(view.host)).toEqual([]);
    await view.unmount();
  } finally {
    canvasStore.setState({ frames: [] });
  }
});

it("keeps native titles off the header and its buttons: the terminal's title is on its name, the model's in the app's hint (P2 #20)", async () => {
  const payload = { ...claude, title: "Fixing the header", model: "claude-haiku-5-5" };
  const view = await mount(<TerminalHeader nodeId="batman" payload={payload} status={{ state: "running" }} onClose={() => {}} />);
  const header = view.host.querySelector("header")!;
  // On the header it showed over the hint of every button in it (Close, ⋯, Remote).
  expect(header.hasAttribute("title")).toBe(false);
  expect(header.querySelector("button[title]")).toBeNull();
  const name = header.querySelector("span[title]")!;
  expect(name.textContent).toBe("Batman");
  expect(name.getAttribute("title")).toBe("Fixing the header\nDouble-click to rename");
  const chip = header.querySelector<HTMLButtonElement>("[data-model]")!;
  await act(async () => tabTo(chip));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 450)));
  expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Model chosen by the router: claude-haiku-5-5");
  await view.unmount();
  // A title that only repeats the name adds nothing to its tooltip.
  const plain = await mount(<TerminalHeader nodeId="batman" payload={claude} status={{ state: "running" }} />);
  expect(plain.host.querySelector("header span[title]")!.getAttribute("title")).toBe("Double-click to rename");
  await plain.unmount();
});

it("writes a quick note from « ⋯ », and the closing menu leaves the keyboard in the note", async () => {
  await seed();
  const view = await mount(<TerminalHeader nodeId="batman" payload={claude} status={{ state: "stopped" }} />);
  const items = await openMore(view.host);
  const entry = items().find((item) => item.textContent === "Quick note")!;
  const more = view.host.querySelector('button[aria-label="More actions"]');
  await act(async () => entry.click());
  expect(quickNote).toHaveBeenCalledWith("batman");
  // The menu gone, Radix would hand the keyboard back to "⋯": the note's text is about to take it.
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(document.activeElement).not.toBe(more);
  await act(async () => new Promise((resolve) => setTimeout(resolve, 200)));
  expect(document.activeElement).toBe(document.querySelector("[data-new-note]"));
  await view.unmount();
});

it("copies its dummyplane:// link from « ⋯ », which an agent reads with read_node: Excalidraw's link bar is hidden on nodes", async () => {
  const writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  await seed();
  const view = await mount(<TerminalHeader nodeId="batman" payload={claude} status={{ state: "stopped" }} />);
  const items = await openMore(view.host);
  await act(async () => items().find((item) => item.textContent === "Copy link")!.click());
  expect(writeText).toHaveBeenCalledWith("dummyplane://terminal/batman");
  await view.unmount();
});

describe("an agent the user started by hand in a Shell terminal", () => {
  const agentMenu = async (host: HTMLElement) => {
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="Agent"]')!;
    await act(async () => trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  };
  const asked = () => {
    const calls: { cmd: string; args: unknown }[] = [];
    mockIPC((cmd, args) => void calls.push({ cmd, args }));
    return calls;
  };

  it("is turned back to a shell from the agent menu, and that process is not reported again", async () => {
    const calls = asked();
    const payload = { ...claude, fromShell: true } as TerminalPayload;
    await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload });
    const view = await mount(<TerminalHeader nodeId="batman" payload={payload} status={{ state: "running" }} />);
    const shell = (await agentMenu(view.host)).find((item) => item.textContent?.trim().startsWith("Terminal"))!;
    await act(async () => shell.click());
    expect(nodesStore.getState().nodes.batman?.payload).toMatchObject({ agent: "shell" });
    expect((nodesStore.getState().nodes.batman?.payload as TerminalPayload).fromShell).toBeUndefined();
    expect(calls).toContainEqual({ cmd: "agent_process_dismiss", args: { nodeId: "batman" } });
    await view.unmount();
  });

  it("reports nothing to the backend when the agent was not started in a shell, or another agent is chosen", async () => {
    const calls = asked();
    await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: claude });
    const view = await mount(<TerminalHeader nodeId="batman" payload={claude} status={{ state: "running" }} />);
    const shell = (await agentMenu(view.host)).find((item) => item.textContent?.trim().startsWith("Terminal"))!;
    await act(async () => shell.click());
    expect(calls.map((call) => call.cmd)).not.toContain("agent_process_dismiss");
    await view.unmount();
    const started = { ...claude, fromShell: true } as TerminalPayload;
    await nodesStore.getState().create("robin", { workspaceId: "w1", kind: "terminal", payload: started });
    const other = await mount(<TerminalHeader nodeId="robin" payload={started} status={{ state: "running" }} />);
    const codex = (await agentMenu(other.host)).find((item) => item.textContent?.trim().startsWith("Codex"))!;
    await act(async () => codex.click());
    expect(calls.map((call) => call.cmd)).not.toContain("agent_process_dismiss");
    await other.unmount();
  });
});

describe("a manager sub-agent's badge", () => {
  it("says Manager beside the name of a sub-agent its spawner opened as a manager, and on no other terminal", async () => {
    const robin = { ...claude, name: "Robin", spawnedBy: "batman", task: "Run the release" } as TerminalPayload;
    const manager = await mount(<TerminalHeader nodeId="robin" payload={{ ...robin, coordinator: true }} status={{ state: "running" }} />);
    const badge = manager.host.querySelector("[data-coordinator]");
    expect(badge?.textContent).toBe("Manager");
    await manager.unmount();
    const plain = await mount(<TerminalHeader nodeId="robin" payload={robin} status={{ state: "running" }} />);
    expect(plain.host.querySelector("[data-coordinator]")).toBeNull();
    await plain.unmount();
  });

  it("is not a mission's Manager's, whose title names its mission", async () => {
    const payload = { ...claude, name: "Manager", title: "Manager · Auth", role: "manager", fleet: "chef" } as TerminalPayload;
    const view = await mount(<TerminalHeader nodeId="mgr" payload={payload} status={{ state: "running" }} />);
    expect(view.host.querySelector("[data-coordinator]")).toBeNull();
    await view.unmount();
  });
});

describe("autonomous mode's marks", () => {
  it("says Auto on an autonomous agent and Decider on a renamed Decider, and nothing on a plain agent or a shell", async () => {
    const mark = async (payload: TerminalPayload) => {
      const view = await mount(<TerminalHeader nodeId="batman" payload={payload} status={{ state: "running" }} />);
      const text = view.host.querySelector("[data-autonomy]")?.textContent ?? null;
      await view.unmount();
      return text;
    };
    expect(await mark({ ...claude, autonomous: true })).toBe("Autonomous");
    // Beside its name once renamed; its default name already says it (2026-12-17).
    expect(await mark({ ...claude, name: "Heimdall", decider: true })).toBe("Decider");
    expect(await mark({ ...claude, name: "Decider", decider: true })).toBeNull();
    expect(await mark(claude)).toBeNull();
    expect(await mark({ ...claude, agent: "shell", autonomous: true })).toBeNull();
  });
});

it("follows the person's layout: a hidden row is gone, a pinned one comes first, a locked one stays", async () => {
  await seed(claude, "running");
  menuLayoutStore.setState({ layouts: { "menu.terminal": { pinned: ["terminal.copyLink"], order: [], hidden: ["terminal.review", "terminal.stop", "terminal.note"] } } });
  try {
    const view = await mount(<TerminalHeader nodeId="batman" payload={claude} status={{ state: "running" }} />);
    const items = await openMore(view.host);
    // Copy link first (pinned, then a separator), Review and the note gone, Stop the process still there: it is locked.
    expect(textOf(items())).toEqual(["Copy link", "Minimize", "Resume the conversation", "New conversation", "Latest in the folder", "Chat view", "Stop the process"]);
    expect(document.querySelector('[role="menu"]')!.children[1]!.getAttribute("role")).toBe("separator");
    await view.unmount();
  } finally {
    menuLayoutStore.setState({ layouts: {} });
  }
});

// The Chat view's menu is this one, in this order (t3/chatMenu.ts).
it("offers a chat what the Chat view's menu offers, in its order: its row in the list and its links each in one sub-menu", async () => {
  const chat = { engine: { threadId: "th-1", model: "claude-sonnet-5-6", launched: true as const }, sessionId: undefined };
  await seed(chat);
  mockIPC((command) => (command === "git_worktree" ? { root: "C:/code", branch: "main", linked: false } : undefined));
  const view = await mount(<TerminalHeader nodeId="batman" payload={{ ...claude, ...chat }} status={{ state: "stopped" }} />);
  const items = await openMore(view.host);
  await vi.waitFor(() => expect(textOf(items())).toContain("New chat on main"));
  expect(textOf(items()).map((text) => text?.replace(/Ctrl\+F$|It has no reply yet$/, ""))).toEqual([
    "Find in this chat",
    "Review changes",
    "Quick note",
    "Rename",
    "New chat on main",
    "In the chat list",
    "Copy",
    "Link to an agent",
    "Restart the chat",
    "Compact the conversation",
    "Terminal view",
    "Terminal view with Remote Control",
    "Draw again",
    "Close",
  ]);
  await view.unmount();
});
