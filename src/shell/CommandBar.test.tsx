// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { activeTerminalStore, setActiveTerminal } from "@/canvas/activeTerminal";
import { canvasStore, EMPTY_VIEW } from "@/canvas/canvasStore";
import type { SceneFrame } from "@/canvas/groups";
import { agentsStore } from "@/agents/agentsStore";
import { sendCommand } from "@/agents/broadcast";
import { HINT_KEY, historyStore } from "@/agents/history";
import { accessibleDescription, getByRole } from "@/lib/a11y";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { readSource } from "@/theme/cssBlocks";
import { CommandBar } from "./CommandBar";
import { barStore } from "./commandBarFocus";

const newAgentWith = vi.hoisted(() => vi.fn(async (_text: string) => true));
vi.mock("@/agents/newAgentWith", () => ({ newAgentWith }));
vi.mock("@/agents/broadcast", () => ({ sendCommand: vi.fn(() => Promise.resolve()) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const terminal = (name: string): NodeRecord => ({
  workspaceId: "w1",
  kind: "terminal",
  payload: { title: name, name, agent: "claude", cwd: "C:/code", shell: "default", command: "" },
});

let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  mockIPC(() => undefined);
  vi.mocked(sendCommand).mockClear();
  nodesStore.setState({ nodes: { t1: terminal("Cyborg"), t2: terminal("Deadpool") } });
  canvasStore.setState({ nodeIds: ["t1", "t2"], frames: [], view: EMPTY_VIEW });
  terminalStatusStore.setState({ statuses: { t1: { state: "running" }, t2: { state: "running" } } });
  activeTerminalStore.setState({ id: null });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<CommandBar />));
  // Called for: when it is there by itself is `./commandBarShown.test.tsx`.
  await act(async () => barStore.setState({ called: true }));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
  canvasStore.setState({ nodeIds: [], frames: [], view: EMPTY_VIEW });
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.setState({ statuses: {} });
  activeTerminalStore.setState({ id: null });
  historyStore.setState({ projectId: null, entries: [], loaded: false });
});

const field = () => host.querySelector("textarea")!;
const sendButton = () => host.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!;
const select = (ids: string[]) => act(async () => canvasStore.setState({ view: { ...EMPTY_VIEW, selectedIds: ids } }));

async function type(value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(field(), value);
    field().setSelectionRange(value.length, value.length);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("enables Send for a selected terminal once an instruction is typed, and sends to it", async () => {
  await select(["t1"]);
  expect(sendButton().disabled).toBe(true);
  await type("run tests");
  expect(sendButton().disabled).toBe(false);
  await act(async () => sendButton().click());
  expect(sendCommand).toHaveBeenCalledWith(["t1"], "run tests");
});

it("keeps Send grey with nothing selected and no @, saying how to target", async () => {
  await type("run tests");
  expect(sendButton().disabled).toBe(true);
  // Send's hint says it, the app's tooltip on its wrapper; never a native title.
  expect(sendButton().hasAttribute("title")).toBe(false);
  expect(sendButton().closest("[data-send-hint]")!.getAttribute("data-send-hint")).toBe("Select agents or type @");
  expect(host.textContent).toContain("Select agents or type @");
});

it("enables Send with nothing selected for @cyborg", async () => {
  await type("@cyborg run tests");
  expect(sendButton().disabled).toBe(false);
  await act(async () => sendButton().click());
  expect(sendCommand).toHaveBeenCalledWith(["t1"], "run tests");
});

it("names an unnamed terminal after its agent: @claude targets it", async () => {
  await act(async () => nodesStore.setState({ nodes: { t1: terminal(""), t2: terminal("Deadpool") } }));
  await type("@claude run tests");
  expect(sendButton().disabled).toBe(false);
  await act(async () => sendButton().click());
  expect(sendCommand).toHaveBeenCalledWith(["t1"], "run tests");
});

it("sends to the members of a selected group frame", async () => {
  const group: SceneFrame = {
    id: "g1",
    name: "Back",
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    group: { role: "general", pantheon: "egypt" },
    memberIds: ["t1", "t2"],
  } as SceneFrame;
  await act(async () => canvasStore.setState({ frames: [group] }));
  await select(["g1"]);
  await type("run tests");
  expect(sendButton().disabled).toBe(false);
  await act(async () => sendButton().click());
  expect(sendCommand).toHaveBeenCalledWith(["t1", "t2"], "run tests");
});

it("does not count a selected node that is not a loaded terminal", async () => {
  await select(["orphan"]);
  await type("run tests");
  expect(sendButton().disabled).toBe(true);
});

const activate = (id: string | null) => act(async () => setActiveTerminal(id));

const chipLabels = () => [...host.querySelectorAll("[data-target-chip]")].map((chip) => chip.textContent);
const removeChip = (label: string) =>
  act(async () => host.querySelector<HTMLButtonElement>(`[data-target-chip] button[aria-label*="${label}"]`)!.click());

it("shows the active terminal as its @ chip with nothing selected, and sends to it", async () => {
  await activate("t1");
  expect(chipLabels()).toEqual(["@cyborg"]);
  await type("run tests");
  expect(sendButton().disabled).toBe(false);
  await act(async () => sendButton().click());
  expect(sendCommand).toHaveBeenCalledWith(["t1"], "run tests");
  // The chip stays for the next one.
  expect(chipLabels()).toEqual(["@cyborg"]);
});

it("moves the chip to the terminal that becomes active, and takes it away when none is", async () => {
  await activate("t1");
  await activate("t2");
  expect(chipLabels()).toEqual(["@deadpool"]);
  await activate(null);
  expect(chipLabels()).toEqual([]);
  expect(field().placeholder).toBe("Message agents");
});

it("sends to nobody once the user removes the active terminal's chip, until another becomes active", async () => {
  await activate("t1");
  await removeChip("@cyborg");
  expect(chipLabels()).toEqual([]);
  await type("run tests");
  expect(sendButton().disabled).toBe(true);
  await activate("t2");
  expect(chipLabels()).toEqual(["@deadpool"]);
  expect(sendButton().disabled).toBe(false);
});

it("lets a typed @ name replace the active terminal's chip, and keeps the user's chips when the active terminal changes", async () => {
  await activate("t1");
  await type("@deadpool run tests");
  // The guess gives way to the name typed.
  expect(chipLabels()).toEqual([]);
  await act(async () => sendButton().click());
  expect(sendCommand).toHaveBeenLastCalledWith(["t2"], "run tests");
  expect(chipLabels()).toEqual(["@deadpool"]);
  await activate(null);
  expect(chipLabels()).toEqual(["@deadpool"]);
});

it("keeps the generic placeholder and a grey Send when no terminal is active", async () => {
  expect(field().placeholder).toBe("Message agents");
  await type("run tests");
  expect(sendButton().disabled).toBe(true);
  expect(host.textContent).not.toContain("To Cyborg");
});

it("prefers the selection to the active terminal", async () => {
  await activate("t1");
  await select(["t2"]);
  expect(chipLabels()).toEqual(["@deadpool"]);
  expect(field().placeholder).not.toContain("Cyborg");
  await type("run tests");
  expect(host.textContent).not.toContain("To Cyborg");
  await act(async () => sendButton().click());
  expect(sendCommand).toHaveBeenCalledWith(["t2"], "run tests");
});

it("shows each selected terminal as its @ chip, in the canvas's order, and sends to them", async () => {
  await select(["t2", "t1"]);
  expect(chipLabels()).toEqual(["@cyborg", "@deadpool"]);
  expect(accessibleDescription(field())).toBe("To @cyborg, @deadpool");
  await type("run tests");
  await act(async () => sendButton().click());
  expect(sendCommand).toHaveBeenCalledWith(["t1", "t2"], "run tests");
  // The chips stay for the next one, while the selection does.
  expect(chipLabels()).toEqual(["@cyborg", "@deadpool"]);
});

it("shows a selected group as its one @ chip, its members not again", async () => {
  const group = { id: "g1", name: "Back", x: 0, y: 0, width: 10, height: 10, group: { role: "general", pantheon: "egypt" }, memberIds: ["t1", "t2"] } as SceneFrame;
  await act(async () => canvasStore.setState({ frames: [group] }));
  await select(["g1", "t1"]);
  expect(chipLabels()).toEqual(["@back"]);
});

it("moves the chips with the selection, and gives the active terminal its chip back once nothing is selected", async () => {
  await activate("t1");
  await select(["t2"]);
  expect(chipLabels()).toEqual(["@deadpool"]);
  await select(["t1", "t2"]);
  expect(chipLabels()).toEqual(["@cyborg", "@deadpool"]);
  await select([]);
  expect(chipLabels()).toEqual(["@cyborg"]);
});

it("sends to nobody it no longer shows: a removed selection chip is not reached through the selection", async () => {
  await select(["t1", "t2"]);
  await removeChip("@cyborg");
  expect(chipLabels()).toEqual(["@deadpool"]);
  await type("run tests");
  await act(async () => sendButton().click());
  expect(sendCommand).toHaveBeenLastCalledWith(["t2"], "run tests");
  await removeChip("@deadpool");
  await type("run tests");
  expect(sendButton().disabled).toBe(true);
  // Another selection brings chips again.
  await select(["t1"]);
  expect(chipLabels()).toEqual(["@cyborg"]);
  expect(sendButton().disabled).toBe(false);
});

it("replaces the chip a send left with a new selection: selecting says who", async () => {
  await type("@deadpool run tests");
  await act(async () => sendButton().click());
  expect(chipLabels()).toEqual(["@deadpool"]);
  await select(["t1"]);
  expect(chipLabels()).toEqual(["@cyborg"]);
  await type("run tests");
  await act(async () => sendButton().click());
  expect(sendCommand).toHaveBeenLastCalledWith(["t1"], "run tests");
});

it("keeps the chips of a draft being written when the selection changes", async () => {
  await type("@deadpool run tests");
  await act(async () => sendButton().click());
  await type("fix the build");
  await select(["t1"]);
  expect(chipLabels()).toEqual(["@deadpool"]);
  await act(async () => sendButton().click());
  expect(sendCommand).toHaveBeenLastCalledWith(["t2"], "fix the build");
});

it("shows the selection again once the user removes their own last chip, never sending to it unseen", async () => {
  await type("@deadpool run tests");
  await act(async () => sendButton().click());
  await select(["t1"]);
  await type("@deadpool run tests");
  await act(async () => sendButton().click());
  expect(chipLabels()).toEqual(["@deadpool"]);
  await removeChip("@deadpool");
  expect(chipLabels()).toEqual(["@cyborg"]);
});

it("prefers an @ target to the active terminal", async () => {
  await activate("t1");
  await type("@deadpool run tests");
  expect(host.textContent).not.toContain("To Cyborg");
  await act(async () => sendButton().click());
  expect(sendCommand).toHaveBeenCalledWith(["t2"], "run tests");
});

it("does not send to the active terminal behind a selection that holds no agent", async () => {
  await activate("t1");
  await select(["orphan"]);
  expect(field().placeholder).not.toContain("Cyborg");
  await type("run tests");
  expect(sendButton().disabled).toBe(true);
  expect(host.textContent).not.toContain("To Cyborg");
});

it("does not count an active terminal that was closed", async () => {
  await activate("t1");
  await act(async () => canvasStore.setState({ nodeIds: ["t2"] }));
  await type("run tests");
  expect(sendButton().disabled).toBe(true);
  expect(field().placeholder).not.toContain("Cyborg");
});

it("does not count an active terminal whose session stopped, and counts it again once it runs", async () => {
  await activate("t1");
  await act(async () => terminalStatusStore.getState().set("t1", { state: "exited", code: 0 }));
  await type("run tests");
  expect(sendButton().disabled).toBe(true);
  await act(async () => terminalStatusStore.getState().set("t1", { state: "running" }));
  expect(sendButton().disabled).toBe(false);
});

it("follows the terminal last entered", async () => {
  await activate("t1");
  await activate("t2");
  await type("run tests");
  await act(async () => sendButton().click());
  expect(sendCommand).toHaveBeenCalledWith(["t2"], "run tests");
});

it("keeps the field's generic name with the active terminal's chip, its target in the description", async () => {
  await activate("t1");
  // The chip of the moment empties the placeholder: the name stays, and says no agent it could stop being.
  expect(field().placeholder).toBe("");
  expect(getByRole(host, "textbox", "Message agents")).toBe(field());
  expect(accessibleDescription(field())).toBe("To @cyborg");
  expect(getByRole(getByRole(host, "list", "Targets"), "button", "Remove @cyborg")).not.toBeNull();
  await removeChip("@cyborg");
  expect(getByRole(host, "textbox", "Message agents")).toBe(field());
});

const addFleet = () =>
  act(async () => {
    nodesStore.setState({ nodes: { ...nodesStore.getState().nodes, f1: { workspaceId: "w1", kind: "fleet", payload: { name: "Fleet" } } } });
    canvasStore.setState({ nodeIds: ["t1", "t2", "f1"] });
  });

it("offers a Fleet in the @ list by its name, and sends to its own session", async () => {
  await addFleet();
  await type("@fle");
  const option = [...host.querySelectorAll('[role="option"]')].find((o) => o.textContent?.includes("@fleet"));
  expect(option?.textContent).toContain("Fleet");
  await type("@fleet plan the migration");
  expect(sendButton().disabled).toBe(false);
  await act(async () => sendButton().click());
  expect(sendCommand).toHaveBeenLastCalledWith(["f1"], "plan the migration");
});

it("leaves the Fleet out of @all: a broadcast is for the agents", async () => {
  await addFleet();
  await type("@all run tests");
  await act(async () => sendButton().click());
  expect(sendCommand).toHaveBeenLastCalledWith(["t1", "t2"], "run tests");
});

it("targets the Fleet that is selected, as it does a selected terminal", async () => {
  await addFleet();
  await select(["f1"]);
  await type("plan it");
  await act(async () => sendButton().click());
  expect(sendCommand).toHaveBeenLastCalledWith(["f1"], "plan it");
});

describe("the tip: Try @all run the tests", () => {
  const TIP = 'Try "@all run the tests"';
  let writes: { key: string; value: unknown }[];

  /** The bar again, on a fresh read of the saved dismissal and of a history that has been read. */
  async function remount(dismissed: boolean | null, history: string[] = []) {
    await act(async () => root.unmount());
    writes = [];
    mockIPC((cmd, args) => {
      if (cmd === "get_setting") return (args as { key: string }).key === HINT_KEY ? dismissed : null;
      if (cmd === "set_setting") writes.push(args as { key: string; value: unknown });
      return undefined;
    });
    historyStore.setState({ projectId: "p1", entries: history, loaded: true });
    root = createRoot(host);
    await act(async () => root.render(<CommandBar />));
    await act(async () => barStore.setState({ called: true }));
  }

  it("is the empty field's placeholder with two agents, and the field keeps its name", async () => {
    await remount(null);
    expect(field().placeholder).toBe(TIP);
    expect(getByRole(host, "textbox", "Message agents")).toBe(field());
  });

  it("is no box above the bar: nothing floats over the controls near it", async () => {
    await remount(null);
    expect(host.querySelector("button[aria-label='Hide the tip']")).toBeNull();
    expect(readSource("shell/ProjectView.tsx")).not.toContain("CommandHint");
    expect(readSource("shell/CommandBar.tsx")).not.toContain("CommandHint");
  });

  it("waits for one agent more: a lone agent has no one to address with @all", async () => {
    await remount(null);
    await act(async () => canvasStore.setState({ nodeIds: ["t1"] }));
    expect(field().placeholder).toBe("Message agents");
    await act(async () => canvasStore.setState({ nodeIds: ["t1", "t2"] }));
    expect(field().placeholder).toBe(TIP);
  });

  it("counts the agents @all reaches: a Fleet and one agent are not two", async () => {
    await remount(null);
    await act(async () => {
      nodesStore.setState({ nodes: { t1: terminal("Cyborg"), f1: { workspaceId: "w1", kind: "fleet", payload: { name: "Fleet" } } } });
      canvasStore.setState({ nodeIds: ["t1", "f1"] });
    });
    expect(field().placeholder).toBe("Message agents");
    await act(async () => {
      nodesStore.setState({ nodes: { ...nodesStore.getState().nodes, t2: terminal("Deadpool") } });
      canvasStore.setState({ nodeIds: ["t1", "f1", "t2"] });
    });
    expect(field().placeholder).toBe(TIP);
  });

  it("stays away once the dismissal is saved", async () => {
    await remount(true);
    expect(field().placeholder).toBe("Message agents");
  });

  it("leaves the chips of the moment their say: a targeted bar has no placeholder", async () => {
    await remount(null);
    await select(["t1"]);
    expect(chipLabels()).toEqual(["@cyborg"]);
    expect(field().placeholder).toBe("");
  });

  it("ends with the first send, for good: the dismissal is saved", async () => {
    await remount(null);
    await type("@cyborg run tests");
    expect(writes).toEqual([]);
    await act(async () => sendButton().click());
    expect(writes).toContainEqual({ key: HINT_KEY, value: true });
    await removeChip("@cyborg");
    expect(field().placeholder).toBe("Message agents");
  });

  it("does not show to someone who has sent before in this project, and saves that too", async () => {
    await remount(null, ["run tests"]);
    expect(field().placeholder).toBe("Message agents");
    expect(writes).toContainEqual({ key: HINT_KEY, value: true });
  });

  it("holds back until the saved commands are read, so it never flashes up and goes", async () => {
    await remount(null);
    await act(async () => historyStore.setState({ loaded: false }));
    expect(field().placeholder).toBe("Message agents");
  });
});

describe("on a canvas with no agent", () => {
  beforeEach(async () => {
    newAgentWith.mockClear();
    await act(async () => {
      agentsStore.setState({ agents: [{ id: "claude", available: true }] as never, loaded: true });
      nodesStore.setState({ nodes: {} });
      canvasStore.setState({ nodeIds: [] });
    });
  });

  it("starts an agent on the line, and empties the field", async () => {
    expect(field().placeholder).toBe("Type a task to start an agent");
    await type("Fix the sign-in loop");
    await act(async () => sendButton().click());
    await vi.waitFor(() => expect(newAgentWith).toHaveBeenCalledWith("Fix the sign-in loop"));
    expect(field().value).toBe("");
    expect(sendCommand).not.toHaveBeenCalled();
  });

  it("gives the line back when no agent started, and starts none on a command", async () => {
    newAgentWith.mockResolvedValueOnce(false);
    await type("Fix the sign-in loop");
    await act(async () => sendButton().click());
    await vi.waitFor(() => expect(newAgentWith).toHaveBeenCalled());
    await vi.waitFor(() => expect(field().value).toBe("Fix the sign-in loop"));
    await type("/compact");
    expect(sendButton().disabled).toBe(true);
  });
});

it("says no coding agent was found when there is no program to start one, with the way to install one over nodes", async () => {
  const before = agentsStore.getState();
  await act(async () => {
    canvasStore.setState({ nodeIds: ["n1"] });
    nodesStore.setState({ nodes: {} });
    agentsStore.setState({ loaded: false, agents: [] });
  });
  expect(field().placeholder).not.toBe("No coding agent found");
  await act(async () => agentsStore.setState({ loaded: true, agents: [] }));
  expect(field().placeholder).toBe("No coding agent found");
  expect(host.querySelector("[data-install-agent]")?.textContent).toBe("Install an agent");
  await act(async () => agentsStore.setState(before));
});
