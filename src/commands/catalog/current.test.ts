// @vitest-environment happy-dom
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { showNode } from "@/canvas/arrive";
import { focusGroup } from "@/canvas/canvasFocus";
import { canvasStore } from "@/canvas/canvasStore";
import { agentsPanelStore } from "@/agents/agentsPanelState";
import { arrangeWorkspace } from "@/agents/arrangeCanvas";
import { pauseAgents, pauseAll, resumeAgent } from "@/agents/broadcast";
import { leaveGroup, requestCloseGroup, setGroupFolded, ungroup } from "@/agents/groups";
import { addFleetToGroup } from "@/fleet/fleets";
import { duplicateTerminal, requestClose } from "@/agents/terminals";
import { expandTerminal, minimizeTerminal } from "@/nodes/terminal/minimize";
import { answerStartsWith } from "@/agents/startQuestion";
import { workspacesStore } from "@/store/workspaces";
import { pasteImageIntoTerminal, pasteIntoTerminal, relaunchTerminal, stopTerminal, terminalSelection } from "@/nodes/terminal/registry";
import { agentActivityStore } from "@/store/agentActivity";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { labelOf, sectionOf, type CommandContext } from "../command";
import { pendingUiRequest } from "../uiRequests";
import { reviewStore } from "@/review/reviewStore";
import { restartChat, sendChat, stopChat } from "@/engine/chatSession";
import { chatStore } from "@/engine/chatStore";
import { applyItem, emptyChat } from "@/engine/reducer";
import { CURRENT } from "./current";
import { catalogMessages } from "./messages";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/canvas/arrive", () => ({ showNode: vi.fn(() => true), arrive: vi.fn(), arrivingNode: vi.fn(() => null) }));
vi.mock("@/canvas/canvasFocus", () => ({ focusGroup: vi.fn(() => true), releaseToCanvas: vi.fn() }));
vi.mock("@/agents/broadcast", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/agents/broadcast")>()),
  pauseAgents: vi.fn(() => Promise.resolve(1)),
  resumeAgent: vi.fn(() => Promise.resolve(true)),
  pauseAll: vi.fn(() => Promise.resolve()),
  resumeAll: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/agents/groups", () => ({ requestCloseGroup: vi.fn(), ungroup: vi.fn(), setGroupFolded: vi.fn(), groupMembers: vi.fn(() => ["batman"]), leaveGroup: vi.fn(), isNest: vi.fn(() => false) }));
vi.mock("@/fleet/fleets", () => ({ addFleetToGroup: vi.fn(() => Promise.resolve()) }));
vi.mock("@/agents/arrangeCanvas", () => ({ arrangeWorkspace: vi.fn() }));
vi.mock("@/agents/terminals", () => ({ duplicateTerminal: vi.fn(() => Promise.resolve()), requestClose: vi.fn() }));
vi.mock("@/nodes/terminal/registry", () => ({
  relaunchTerminal: vi.fn(),
  stopTerminal: vi.fn(),
  terminalSelection: vi.fn(() => ""),
  pasteIntoTerminal: vi.fn(),
  // An image goes in as a saved file's path: true when the clipboard holds one and no text.
  pasteImageIntoTerminal: vi.fn((_id: string, data: DataTransfer) => data.getData("text/plain") === "" && data.types.includes("Files")),
}));
vi.mock("@/nodes/terminal/minimize", () => ({ minimizeTerminal: vi.fn(() => true), expandTerminal: vi.fn(() => true) }));
vi.mock("@/engine/chatSession", () => ({ restartable: vi.fn(() => true), restartChat: vi.fn(() => Promise.resolve(true)), sendChat: vi.fn(() => Promise.resolve(true)), stopChat: vi.fn(() => Promise.resolve()) }));
/** What the clipboard holds in a test: "echo hi" unless a test puts an image there. */
let clipboard: { text: string; image: boolean } = { text: "echo hi", image: false };
vi.mock("@/radial/bridges", () => ({
  readClipboard: vi.fn(() =>
    Promise.resolve({ getData: () => clipboard.text, types: clipboard.image ? ["Files"] : ["text/plain"] } as unknown as DataTransfer),
  ),
  clipboardTextOf: vi.fn((data: DataTransfer) => data.getData("text/plain") || null),
}));

const ctx = (terminalId: string | null): CommandContext => ({ project: true, workspaceId: "w1", terminalCount: 2, terminalId });
const find = (id: string) => CURRENT.find((c) => c.id === id)!;
const ids = (c: CommandContext) => CURRENT.filter((command) => command.available(c)).map((command) => command.id);

beforeAll(async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("batman", {
    workspaceId: "w1",
    kind: "terminal",
    payload: { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "", sessionId: "s1" },
  });
  await nodesStore.getState().create("cyborg", {
    workspaceId: "w1",
    kind: "terminal",
    payload: { title: "Cyborg", name: "Cyborg", agent: "codex", cwd: "C:/code", shell: "default", command: "" },
  });
});
beforeEach(() => {
  canvasStore.setState({
    frames: [{ id: "g1", name: "Serveurs", x: 0, y: 0, width: 10, height: 10, group: { role: "backend", pantheon: "egypt" }, memberIds: ["batman"] }],
  });
  terminalStatusStore.getState().set("batman", { state: "running" });
  terminalStatusStore.getState().set("cyborg", { state: "stopped" });
  agentActivityStore.getState().apply({ nodeId: "batman", activity: "working", since: 0 });
});
afterAll(() => clearMocks());

describe("Terminal · <prénom> and Groupe · <nom>", () => {
  it("names a section by its kind alone while no agent and no group is picked, as Keyboard shortcuts lists it", () => {
    expect(sectionOf(find("terminal.rename"), { ...ctx("batman"), terminalId: null })).toBe("Terminal");
    expect(catalogMessages.sections.group("")).toBe("Group");
  });

  it("names its sections after the terminal of the moment and its group", () => {
    expect(sectionOf(find("terminal.rename"), ctx("batman"))).toBe("Terminal · Batman");
    expect(sectionOf(find("group.rename"), ctx("batman"))).toBe("Group · Serveurs");
    expect(CURRENT.map((c) => labelOf(c, ctx("batman")))).toEqual([
      "Rename",
      "Duplicate",
      "Chat view",
      "Terminal view",
      "Terminal view with Remote Control",
      "Review changes",
      "Restart",
      "Resume the conversation",
      "New conversation",
      "Latest in the folder",
      "Restart the chat",
      "Compact the conversation",
      "Find in this chat",
      "Draw again",
      "Stop its work",
      "Default model at next start",
      "Stop the process",
      "Pause",
      "Resume",
      "Minimize",
      "Expand",
      "Quick note",
      "Close",
      "Link to an agent",
      "Leave the group",
      "Copy",
      "Add to a chat",
      "Paste",
      "Copy link",
      "Copy link for agents",
      "Rename the group",
      "Notes of the group",
      "Remote Control",
      "Add an agent",
      "Link a Fleet",
      "Arrange the group",
      "Choose a group layout",
      "Arrange the group as a tree",
      "Fold the group",
      "Ungroup",
      "Close the group",
      "Pause group",
      "Resume group",
      "Zoom to group",
    ]);
  });

  it("offers each function under the rules of its button", () => {
    expect(ids(ctx(null))).toEqual([]);
    // Batman runs and works: no Resume; in a group.
    expect(ids(ctx("batman"))).toEqual([
      "terminal.rename",
      "terminal.duplicate",
      "terminal.continueAsChat",
      "terminal.review",
      "terminal.relaunch",
      "terminal.resumeSession",
      "terminal.newSession",
      "terminal.continueLatest",
      "terminal.stop",
      "terminal.pause",
      "terminal.minimize",
      "terminal.note",
      "terminal.close",
      "terminal.link",
      "terminal.leaveGroup",
      "terminal.copy",
      "terminal.addToChat",
      "terminal.paste",
      "terminal.copyLink",
      "group.rename",
      "group.notes",
      "group.remoteControl",
      "group.addAgent",
      "group.linkFleet",
      "group.arrange",
      "group.arrangeAs",
      "group.arrangeTree",
      "group.fold",
      "group.ungroup",
      "group.close",
      "group.pause",
      "group.resume",
      "group.frame",
    ]);
    // Cyborg is stopped and outside any group.
    expect(ids(ctx("cyborg"))).toEqual(["terminal.rename", "terminal.duplicate", "terminal.review", "terminal.relaunch", "terminal.minimize", "terminal.note", "terminal.close", "terminal.link", "terminal.copy", "terminal.addToChat", "terminal.paste", "terminal.copyLink"]);
  });

  it("restarts nothing while the terminal is being started already: a second start would kill the first's session (review 12 Nov)", async () => {
    terminalStatusStore.getState().restart("batman", 1);
    try {
      await find("terminal.relaunch").run(ctx("batman"));
      expect(relaunchTerminal).not.toHaveBeenCalled();
    } finally {
      terminalStatusStore.getState().restart("batman", -1);
    }
    await find("terminal.relaunch").run(ctx("batman"));
    expect(relaunchTerminal).toHaveBeenCalledTimes(1);
  });

  it("acts on the terminal of the moment, as its header and the panel's row do", async () => {
    await find("terminal.duplicate").run(ctx("batman"));
    expect(duplicateTerminal).toHaveBeenCalledWith("w1", "batman");
    await find("terminal.relaunch").run(ctx("batman"));
    expect(vi.mocked(relaunchTerminal).mock.calls[0][0]).toBe("batman");
    expect(vi.mocked(relaunchTerminal).mock.calls[0][2]).toBe("resume");
    await find("terminal.relaunch").run(ctx("cyborg"));
    expect(vi.mocked(relaunchTerminal).mock.calls[1][2]).toBe("new");
    await find("terminal.stop").run(ctx("batman"));
    expect(stopTerminal).toHaveBeenCalledWith("batman");
    await find("terminal.pause").run(ctx("batman"));
    expect(pauseAgents).toHaveBeenCalledWith(["batman"], "person");
    agentActivityStore.getState().apply({ nodeId: "batman", activity: "idle", since: 0 });
    await find("terminal.resume").run(ctx("batman"));
    expect(resumeAgent).toHaveBeenCalledWith("batman");
    await find("terminal.close").run(ctx("cyborg"));
    expect(requestClose).toHaveBeenCalledWith("cyborg");
  });

  it("takes the terminal of the moment out of its group, offered only to one that stands in a group", async () => {
    expect(find("terminal.leaveGroup").available(ctx("batman"))).toBe(true);
    expect(find("terminal.leaveGroup").available(ctx("cyborg"))).toBe(false);
    await find("terminal.leaveGroup").run(ctx("batman"));
    expect(leaveGroup).toHaveBeenCalledWith("batman");
  });

  it("shows the terminal without taking the keyboard, then opens its name editor", async () => {
    await find("terminal.rename").run(ctx("cyborg"));
    expect(showNode).toHaveBeenCalledWith("cyborg");
    expect(pendingUiRequest()).toEqual({ kind: "renameTerminal", id: "cyborg" });
  });

  it("acts on the group of the moment, as its menu does", async () => {
    await find("group.linkFleet").run(ctx("batman"));
    expect(addFleetToGroup).toHaveBeenCalledWith("g1");
    expect(labelOf(find("group.fold"), ctx("batman"))).toBe("Fold the group");
    await find("group.fold").run(ctx("batman"));
    expect(setGroupFolded).toHaveBeenLastCalledWith("g1", true);
    canvasStore.setState({ frames: [{ ...canvasStore.getState().frames[0], group: { role: "backend", pantheon: "egypt", folded: true } }] as never });
    expect(labelOf(find("group.fold"), ctx("batman"))).toBe("Unfold the group");
    await find("group.fold").run(ctx("batman"));
    expect(setGroupFolded).toHaveBeenLastCalledWith("g1", false);
    canvasStore.setState({ frames: [{ ...canvasStore.getState().frames[0], group: { role: "backend", pantheon: "egypt" } }] as never });
    await find("group.ungroup").run(ctx("batman"));
    expect(ungroup).toHaveBeenCalledWith("g1");
    await find("group.close").run(ctx("batman"));
    expect(requestCloseGroup).toHaveBeenCalledWith("g1");
    // Add an agent: the list of agents at the middle of the canvas from the palette, and the Agents panel, which a group with no agent of its own is not listed in, left alone.
    agentsPanelStore.setState({ open: false, filter: "waiting" });
    await find("group.addAgent").run(ctx("batman"));
    expect(agentsPanelStore.getState()).toMatchObject({ open: false, filter: "waiting" });
    expect(pendingUiRequest()).toEqual({ kind: "groupAgentMenu", id: "g1", at: { x: 0, y: 0 } });
    // From the group's ring: at the press, for the group the ring points at (no terminal of the moment needed).
    await find("group.addAgent").run({ ...ctx(null), groupId: "g1", at: { x: 10, y: 20 } });
    // The scene point too: the agent picked takes the group's free cell nearest the press.
    expect(pendingUiRequest()).toEqual({ kind: "groupAgentMenu", id: "g1", at: { x: 10, y: 20 }, place: { x: 10, y: 20 } });
    await find("group.rename").run(ctx("batman"));
    // From the palette: the keyboard asked, the view lands at once.
    expect(focusGroup).toHaveBeenCalledWith("g1", "keyboard");
    // Arrange inside the group alone: scene.arrange of its frame, one undo.
    await find("group.arrange").run(ctx("batman"));
    expect(arrangeWorkspace).toHaveBeenLastCalledWith("w1", { only: ["g1"], undoable: true });
    // As…: the list of layouts, for the group, at the middle of the canvas, from the palette; nothing arranged yet.
    vi.mocked(arrangeWorkspace).mockClear();
    await find("group.arrangeAs").run(ctx("batman"));
    expect(pendingUiRequest()).toEqual({ kind: "arrangeMenu", workspaceId: "w1", target: { kind: "group", id: "g1" }, at: { x: 0, y: 0 } });
    // From the group's ring, at the point of the press.
    await find("group.arrangeAs").run({ ...ctx("batman"), groupId: "g1", at: { x: 10, y: 20 } });
    expect(pendingUiRequest()).toMatchObject({ kind: "arrangeMenu", target: { kind: "group", id: "g1" } });
    expect(arrangeWorkspace).not.toHaveBeenCalled();
    // As a tree, whatever the setting holds: who opened whom, downward, inside the frame; one undo.
    await find("group.arrangeTree").run(ctx("batman"));
    expect(arrangeWorkspace).toHaveBeenLastCalledWith("w1", { only: ["g1"], layout: "tree", undoable: true });
  });

  it("copies the terminal's selection, greyed without one, and pastes the clipboard into it", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(() => Promise.resolve()) }, configurable: true });
    expect(find("terminal.copy").disabled!(ctx("batman"))).toBe("nothing selected");
    vi.mocked(terminalSelection).mockReturnValue("ls -la");
    expect(find("terminal.copy").disabled!(ctx("batman"))).toBeNull();
    await find("terminal.copy").run(ctx("batman"));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("ls -la");
    await find("terminal.paste").run(ctx("batman"));
    expect(pasteIntoTerminal).toHaveBeenCalledWith("batman", "echo hi");
  });

  it("copies the terminal's dummyplane:// link, which an agent reads with read_node", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(() => Promise.resolve()) }, configurable: true });
    expect(labelOf(find("terminal.copyLink"), ctx("batman"))).toBe("Copy link");
    await find("terminal.copyLink").run(ctx("batman"));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("dummyplane://terminal/batman");
  });

  it("pastes a clipboard image into the terminal as Ctrl+V does, not as text", async () => {
    clipboard = { text: "", image: true };
    try {
      vi.mocked(pasteIntoTerminal).mockClear();
      await find("terminal.paste").run(ctx("batman"));
      expect(pasteImageIntoTerminal).toHaveBeenCalledWith("batman", expect.anything());
      expect(pasteIntoTerminal).not.toHaveBeenCalled();
    } finally {
      clipboard = { text: "echo hi", image: false };
    }
  });

  it("acts on the group the radial menu points at, not the terminal's", async () => {
    const pointed = { ...ctx("cyborg"), groupId: "g1", at: { x: 10, y: 20 } };
    expect(sectionOf(find("group.rename"), pointed)).toBe("Group · Serveurs");
    await find("group.pause").run(pointed);
    expect(pauseAll).toHaveBeenCalledWith(["batman"]);
    await find("group.frame").run(pointed);
    // The ring is pressed with the pointer: the view glides there.
    expect(focusGroup).toHaveBeenLastCalledWith("g1", "pointer");
    expect(find("group.pause").available({ ...ctx("cyborg"), groupId: "gone" })).toBe(false);
  });
});

it("opens the review of the terminal of the moment", async () => {
  await find("terminal.review").run(ctx("cyborg"));
  expect(reviewStore.getState().nodeId).toBe("cyborg");
});


describe("a target that went between the palette and Entrée", () => {
  it("does nothing, without a TypeError: the group is gone", async () => {
    canvasStore.setState({ frames: [] });
    for (const id of ["group.rename", "group.addAgent", "group.linkFleet", "group.arrange", "group.arrangeAs", "group.arrangeTree", "group.fold", "group.ungroup", "group.close", "group.pause", "group.resume", "group.frame"]) {
      await expect(Promise.resolve(find(id).run(ctx("batman")))).resolves.toBeUndefined();
    }
    expect(ungroup).not.toHaveBeenCalled();
    expect(requestCloseGroup).not.toHaveBeenCalled();
  });

  it("does nothing for Restart when the terminal is gone", async () => {
    vi.mocked(relaunchTerminal).mockClear();
    await expect(Promise.resolve(find("terminal.relaunch").run(ctx("closed")))).resolves.toBeUndefined();
    expect(relaunchTerminal).not.toHaveBeenCalled();
  });
});

describe("Resume the session, New session, Latest in the folder, Default model", () => {
  it("are offered where the CLI resumes, each with its glyph, and greyed with the reason while a restart is under way", () => {
    // Cyborg is a Codex terminal with no conversation saved yet: none of the three is offered, nor a default model it has none of.
    expect(ids(ctx("cyborg"))).not.toContain("terminal.resumeSession");
    expect(ids(ctx("cyborg"))).not.toContain("terminal.modelDefault");
    expect(["terminal.resumeSession", "terminal.newSession", "terminal.continueLatest", "terminal.modelDefault", "terminal.stop", "terminal.copyLink"].map((id) => find(id).icon)).toEqual([
      "resumeSession",
      "newSession",
      "continueLatest",
      "toDefault",
      "stop",
      "copyLink",
    ]);
    expect(find("terminal.stop").tone).toBe("danger");
    expect(find("terminal.resumeSession").disabled!(ctx("batman"))).toBeNull();
    terminalStatusStore.getState().restart("batman", 1);
    try {
      for (const id of ["terminal.relaunch", "terminal.resumeSession", "terminal.newSession", "terminal.continueLatest"]) {
        expect(find(id).disabled!(ctx("batman")), id).toBe("a restart is under way");
      }
    } finally {
      terminalStatusStore.setState({ restarts: {} });
    }
  });

  it("follow the capability table: Codex resumes once it holds its conversation, without a latest; Gemini and Grok Build do all three; the others none", () => {
    const cyborg = nodesStore.getState().nodes.cyborg!.payload as TerminalPayload;
    const offered = (patch: Partial<TerminalPayload>) => {
      nodesStore.getState().update("cyborg", { ...cyborg, sessionId: undefined, ...patch });
      return ["terminal.resumeSession", "terminal.newSession", "terminal.continueLatest"].filter((id) => find(id).available(ctx("cyborg")));
    };
    try {
      expect(offered({ sessionId: "thread-1" })).toEqual(["terminal.resumeSession", "terminal.newSession"]);
      expect(offered({ agent: "gemini", sessionId: "s1" })).toEqual(["terminal.resumeSession", "terminal.newSession", "terminal.continueLatest"]);
      // A node of a CLI that is started on an id, saved before ids: nothing held to take up, and Resume would name one it never saw.
      expect(offered({ agent: "gemini" })).toEqual([]);
      expect(offered({ agent: "grok", sessionId: "s1" })).toEqual(["terminal.resumeSession", "terminal.newSession", "terminal.continueLatest"]);
      for (const agent of ["qwen", "cursor", "opencode", "aider", "ollama", "shell"] as const) expect(offered({ agent, sessionId: "s1" }), agent).toEqual([]);
    } finally {
      nodesStore.getState().update("cyborg", cyborg);
    }
  });

  it("restart a session as it is once the question before it was answered, not as it was at the press", async () => {
    const before = terminalOf(nodesStore.getState().nodes.batman)!;
    const workspaces = workspacesStore.getState().workspaces;
    const { workspaceId } = nodesStore.getState().nodes.batman;
    workspacesStore.setState({ workspaces: [{ id: workspaceId, projectId: "p1" }] as never });
    answerStartsWith(async () => {
      nodesStore.getState().update("batman", { cwd: "C:/example-project/web" });
      return "start";
    });
    try {
      for (const id of ["terminal.relaunch", "terminal.resumeSession", "terminal.newSession"]) {
        nodesStore.getState().update("batman", { cwd: before.cwd });
        await find(id).run(ctx("batman"));
        expect(relaunchTerminal, id).toHaveBeenLastCalledWith("batman", expect.objectContaining({ cwd: "C:/example-project/web" }), expect.any(String));
      }
    } finally {
      answerStartsWith(null);
      workspacesStore.setState({ workspaces });
      nodesStore.getState().update("batman", before);
    }
  });

  it("restart a Claude session by its conversation, a new one, or the folder's latest, and clear the model", async () => {
    vi.mocked(relaunchTerminal).mockClear();
    await find("terminal.resumeSession").run(ctx("batman"));
    expect(relaunchTerminal).toHaveBeenLastCalledWith("batman", expect.objectContaining({ agent: "claude" }), "resume");
    await vi.waitFor(() => expect(terminalStatusStore.getState().restarts.batman ?? 0).toBe(0));
    await find("terminal.continueLatest").run(ctx("batman"));
    expect(relaunchTerminal).toHaveBeenLastCalledWith("batman", expect.objectContaining({ agent: "claude" }), "continue");
    await vi.waitFor(() => expect(terminalStatusStore.getState().restarts.batman ?? 0).toBe(0));
    await find("terminal.newSession").run(ctx("batman"));
    expect(relaunchTerminal).toHaveBeenLastCalledWith("batman", expect.objectContaining({ sessionId: expect.any(String) }), "new");
    nodesStore.getState().update("batman", { model: "claude-haiku-5-5" });
    expect(find("terminal.modelDefault").available(ctx("batman"))).toBe(true);
    await find("terminal.modelDefault").run(ctx("batman"));
    expect(find("terminal.modelDefault").available(ctx("batman"))).toBe(false);
  });
});

describe("Minimize / Expand", () => {
  it("offers Minimize on an open terminal and Expand on a minimized one, never both", () => {
    expect(ids(ctx("cyborg"))).toContain("terminal.minimize");
    expect(ids(ctx("cyborg"))).not.toContain("terminal.expand");
    nodesStore.getState().update("cyborg", { minimized: true });
    expect(ids(ctx("cyborg"))).toContain("terminal.expand");
    expect(ids(ctx("cyborg"))).not.toContain("terminal.minimize");
    nodesStore.getState().update("cyborg", { minimized: undefined });
  });

  it("minimizes the terminal of the moment, and expands it where it is, the view following", async () => {
    await find("terminal.minimize").run(ctx("cyborg"));
    expect(minimizeTerminal).toHaveBeenCalledWith("cyborg");
    vi.mocked(showNode).mockClear();
    await find("terminal.expand").run(ctx("cyborg"));
    expect(expandTerminal).toHaveBeenCalledWith("cyborg");
    expect(showNode).toHaveBeenCalledWith("cyborg");
  });
});

describe("a chat run by the engine (its agent is the engine's, it has no process)", () => {
  const chat = (launched: boolean): TerminalPayload => ({ title: "Flash", name: "Flash", agent: "claude", cwd: "C:/code", shell: "default", command: "", sessionId: "s2", engine: { threadId: "t-flash", model: "claude-opus-5-6", ...(launched ? { launched: true as const } : {}) } });
  const at = (status: string) => ({ kind: "event", sequence: 1, event: { type: "run.updated", runId: "run-1", payload: { id: "run-1", ordinal: 1, status, begun: true } } });

  beforeAll(async () => {
    await nodesStore.getState().create("flash", { workspaceId: "w1", kind: "terminal", payload: chat(true) });
    await nodesStore.getState().create("flash-new", { workspaceId: "w1", kind: "terminal", payload: chat(false) });
  });

  it("offers its own Restart and /compact, never a process's restart, resume, model reset, copy or paste", () => {
    const offered = ids(ctx("flash"));
    expect(offered).toEqual(expect.arrayContaining(["chat.restart", "chat.compact", "terminal.duplicate", "terminal.note", "terminal.copyLink", "terminal.close"]));
    for (const id of ["terminal.relaunch", "terminal.resumeSession", "terminal.newSession", "terminal.continueLatest", "terminal.modelDefault", "terminal.stop", "terminal.minimize", "terminal.copy", "terminal.paste", "terminal.addToChat", "chat.stop"]) {
      expect(offered, id).not.toContain(id);
    }
    // A terminal has none of a chat's.
    expect(ids(ctx("batman")).filter((id) => id.startsWith("chat."))).toEqual([]);
  });

  it("has nothing to restart or compact before the engine had its thread", () => {
    expect(ids(ctx("flash-new"))).not.toContain("chat.restart");
    expect(ids(ctx("flash-new"))).not.toContain("chat.compact");
  });

  it("restarts its agent, and sends /compact as the person's message", async () => {
    await find("chat.restart").run(ctx("flash"));
    expect(restartChat).toHaveBeenCalledWith("flash");
    await find("chat.compact").run(ctx("flash"));
    expect(sendChat).toHaveBeenCalledWith("flash", "/compact");
  });

  it("while its agent works: Stop instead, and Restart and /compact say why they wait", async () => {
    chatStore.getState().update("flash", () => [at("running")].reduce(applyItem, emptyChat));
    try {
      expect(ids(ctx("flash"))).toContain("chat.stop");
      expect(find("chat.restart").disabled?.(ctx("flash"))).toBe("It is at work: stop it first");
      expect(find("chat.compact").disabled?.(ctx("flash"))).toBe("It is at work: stop it first");
      await find("chat.stop").run(ctx("flash"));
      expect(stopChat).toHaveBeenCalledWith("flash", "person");
    } finally {
      chatStore.getState().update("flash", () => emptyChat);
    }
  });
});
