// @vitest-environment happy-dom
import { QUESTION_TABS } from "@/agents/dialogFixtures";
import { STORED_FLEET_KIND } from "@/canvas/nodeElement";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi, beforeEach } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { canvasStore } from "@/canvas/canvasStore";
import { forgetScene, rememberScene } from "@/canvas/sceneCache";
import { nodesStore, terminalOf } from "@/store/nodes";
import { answer, handleCall, replyable } from "./router";
import { fleetSession } from "@/nodes/terminal/launch";
import type { McpCall } from "@/ipc/mcp";
import { pauseAgents } from "@/agents/broadcast";
import { setRemoteControl } from "@/agents/remoteControl";
import { ptySendText } from "@/ipc/pty";
import { trackInput } from "@/nodes/terminal/draft";
import { freshText, relaunchTerminal, terminalText } from "@/nodes/terminal/registry";
import { wakeFinished } from "@/agents/finishedStop";
import { notify } from "@/mission/events";
import { endMission, reassignTask } from "@/mission/launch";
import { stopMission } from "@/mission/stop";
import { missionOf, setMission, setFleetClosed, updateMember } from "@/mission/store";
import { workspacesStore } from "@/store/workspaces";
import { agentActivityStore } from "@/store/agentActivity";
import { terminalStatusStore } from "@/store/terminalStatus";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { messages } from "@/i18n";
import { presetMessages } from "./presetMessages";

vi.mock("@/ipc/pty", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/ipc/pty")>()), ptySendText: vi.fn(() => Promise.resolve()) }));
vi.mock("@/nodes/terminal/registry", () => ({ terminalText: vi.fn(() => "ligne 1\nligne 2"), relaunchTerminal: vi.fn(() => Promise.resolve()), isLiveInRust: vi.fn(() => false), freshText: vi.fn(() => "") }));
// The start of a stopped finished agent (`@/agents/finishedStop`): its own tests cover it.
vi.mock("@/agents/finishedStop", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agents/finishedStop")>()), wakeFinished: vi.fn(() => Promise.resolve(true)) }));
vi.mock("@/mission/launch", () => ({
  mergeMission: vi.fn(() => Promise.resolve("Branch dummyplane/auth :\nBatman : merged")),
  endMission: vi.fn(),
  reassignTask: vi.fn(() => Promise.resolve({ name: "Aquaman" })),
  deliveryPending: vi.fn(() => false),
}));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
vi.mock("@/agents/broadcast", () => ({ pauseAgents: vi.fn(() => Promise.resolve(1)) }));
vi.mock("@/agents/remoteControl", () => ({ setRemoteControl: vi.fn() }));
vi.mock("@/mission/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/mission/store")>()),
  linkedTeamAgents: vi.fn(() => [{ nodeId: "batman", name: "Batman" }]),
}));

vi.mock("@excalidraw/excalidraw", () => ({}));

const call = (nodeId: string, name: string, args: Record<string, unknown>) =>
  answer({ callId: 1, nodeId, method: "tools/call", params: { name, arguments: args } });
const textOf = (result: unknown) => (result as { content: { text: string }[] }).content[0].text;
/** What spawn_agent requires besides its task: a pick of none of each kind. */
const NO_EXTRAS = { skills: [], mcp_servers: [], plugins: [] };

beforeAll(async () => {
  mockIPC(() => undefined);
  workspacesStore.setState({ activeId: "w1" });
  canvasStore.setState({ api: { getSceneElements: () => [], getSceneElementsIncludingDeleted: () => [] } as never });
  await nodesStore.getState().create("batman", {
    workspaceId: "w1",
    kind: "terminal",
    payload: { title: "", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" },
  });
  await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "chef" } });
});

beforeEach(() => {
  // The router as before Settings had one: only a switch set on routes. The global setting has its own tests.
  modelRouterStore.setState({ on: false, levels: {} });
});

describe("the notes tool", () => {
  const notes = (node: string) => call(node, "notes", {});
  afterEach(() => void mockIPC(() => undefined));

  it("answers agents and fleets alike, with the same tool", async () => {
    mockIPC((command) => (command === "notes_agent_list" ? [{ name: "Auth", attached: true }] : undefined));
    expect(textOf(await notes("batman"))).toContain("Auth (attached to your group)");
    expect(textOf(await notes("chef"))).toContain("Auth");
  });

  it("answers an agent whose project is not on screen", async () => {
    mockIPC((command) => (command === "notes_agent_list" ? [] : undefined));
    expect(await notes("elsewhere")).not.toHaveProperty("isError");
  });
});

describe("the agent's tools", () => {
  it("lists them for any Claude session", async () => {
    const list = (await answer({ callId: 1, nodeId: "batman", method: "tools/list", params: {} })) as { tools: { name: string; inputSchema: object }[] };
    expect(list.tools.map((t) => t.name)).toEqual(["declare_steps", "step", "report", "spawn_agent", "installed_extras", "make_worktree", "warm_worktree", "open_conversation", "quick_note", "linked_agents", "message_agent", "read_agent", "link_agent", "linked_boards", "add_board_card", "update_board_card", "move_board_card", "delete_board_card", "add_board_column", "update_board_column", "delete_board_column", "rename_board", "delete_board", "open_board", "show_output", "output_guide", "draw", "read_drawings", "erase_drawing", "list_nodes", "delete_node", "create_group", "update_group", "arrange_group", "ungroup", "delete_group", "close_agent", "write_project_note", "delete_project_note", "list_presets", "create_preset", "update_preset", "preset_guide", "remember", "forget", "skills", "skill", "suggest", "run_command", "answer_dialog", "hand_off", "read_node", "notes", "memory"]);
    expect(list.tools.every((t) => typeof t.inputSchema === "object")).toBe(true);
  });

  it("lists every agent tool to a manager sub-agent but the top agent's quick note, spawn_agent with its role: no mission's Manager's", async () => {
    await nodesStore.getState().create("robin", {
      workspaceId: "w1",
      kind: "terminal",
      payload: { title: "", name: "Robin", agent: "claude", cwd: "C:/code", shell: "default", command: "", spawnedBy: "batman", coordinator: true },
    });
    const list = (await answer({ callId: 1, nodeId: "robin", method: "tools/list", params: {} })) as { tools: { name: string; inputSchema: { properties: object } }[] };
    const agent = (await answer({ callId: 1, nodeId: "batman", method: "tools/list", params: {} })) as { tools: { name: string }[] };
    expect(list.tools.map((t) => t.name)).toEqual(agent.tools.map((t) => t.name).filter((name) => name !== "quick_note"));
    for (const name of ["spawn_agent", "open_board", "move_board_card", "message_agent", "link_agent", "report"]) expect(list.tools.map((t) => t.name)).toContain(name);
    expect(list.tools.find((t) => t.name === "spawn_agent")!.inputSchema.properties).toHaveProperty("role");
    nodesStore.getState().close("robin");
  });

  it("lists the preset tools to an agent alone, never to a Fleet or a mission's Manager, and routes them", async () => {
    const PRESET = ["list_presets", "create_preset", "update_preset", "preset_guide"];
    const names = async (nodeId: string) => ((await answer({ callId: 1, nodeId, method: "tools/list", params: {} })) as { tools: { name: string }[] }).tools.map((t) => t.name);
    await nodesStore.getState().create("boss", {
      workspaceId: "w1",
      kind: "terminal",
      payload: { title: "", name: "Boss", agent: "claude", cwd: "C:/code", shell: "default", command: "", role: "manager", fleet: "chef" },
    });
    try {
      expect(await names("batman")).toEqual(expect.arrayContaining(PRESET));
      for (const nodeId of ["chef", "boss"]) {
        const listed = await names(nodeId);
        for (const name of PRESET) expect(listed, `${nodeId} ${name}`).not.toContain(name);
        // The guide needs no project: it would answer if their call reached the preset tools.
        expect(await call(nodeId, "preset_guide", {}), nodeId).toMatchObject({ isError: true });
      }
    } finally {
      nodesStore.getState().close("boss");
    }
    const guide = await call("batman", "preset_guide", {});
    expect(guide).not.toHaveProperty("isError");
    expect(textOf(guide)).toContain("# Choosing a preset");
    // This file gives batman's workspace no project: the tool itself answers that, not the router's "unknown".
    expect(textOf(await call("batman", "list_presets", {}))).toBe(messages(presetMessages).refused.noProject);
  });

  it("routes spawn_agent to the agent's sub-agent, a task required", async () => {
    const result = (await call("batman", "spawn_agent", { title: "Tests", ...NO_EXTRAS })) as { isError?: boolean };
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("Give the sub-agent its task");
  });

  it("refuses an agent's spawn_agent that leaves out skills, mcp_servers or plugins, before anything else is read", async () => {
    const result = (await call("batman", "spawn_agent", { task: "Do it" })) as { isError?: boolean };
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("skills, mcp_servers and plugins are required");
    expect(textOf(await call("batman", "spawn_agent", { task: "Do it", skills: [], plugins: [] }))).toContain("mcp_servers is required");
  });

  it("hands spawn_agent its role as the agent sent it, a role it does not know refused", async () => {
    const result = (await call("batman", "spawn_agent", { task: "Do it", role: "boss", ...NO_EXTRAS })) as { isError?: boolean };
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Unknown role "boss"');
  });

  it("declares and marks the terminal's steps, saved in its payload", async () => {
    expect(textOf(await call("batman", "declare_steps", { steps: ["Plan", "Code"] }))).toBe("2 steps declared.");
    expect(textOf(await call("batman", "step", { title: "Plan", state: "done" }))).toBe("Plan: done.");
    expect(terminalOf(nodesStore.getState().nodes.batman)?.steps).toEqual([
      { title: "Plan", state: "fait" },
      { title: "Code", state: "a_venir" },
    ]);
  });

  it("answers mistakes with a readable error, the payload untouched", async () => {
    const before = terminalOf(nodesStore.getState().nodes.batman)?.steps;
    const wrong = (await call("batman", "step", { title: "Plan", state: "fini" })) as { isError?: boolean };
    expect(wrong.isError).toBe(true);
    expect((await call("batman", "declare_steps", {})) as { isError?: boolean }).toMatchObject({ isError: true });
    // Final review H1: a long title is refused before anything changes, not after.
    expect((await call("batman", "step", { title: "Implémentation du middleware d'authentification", state: "done" })) as { isError?: boolean }).toMatchObject({ isError: true });
    expect(textOf(await call("batman", "voler", {}))).toBe("Unknown tool: voler");
    expect(textOf(await call("gone", "step", { title: "Plan", state: "done" }))).toBe("This terminal is no longer on the canvas.");
    expect(textOf(await call("chef", "step", { title: "Plan", state: "done" }))).toBe("This tool is for agents.");
    expect(terminalOf(nodesStore.getState().nodes.batman)?.steps).toEqual(before);
  });

  it("says there is no mission to report to, outside one", async () => {
    expect(textOf(await call("batman", "report", { summary: "Fait", status: "done" }))).toBe("No mission under way: nothing to pass on.");
  });
});

describe("a Fleet's tools for the agents wired to it", () => {
  // The mocked `linkedTeamAgents` wires Batman to every Fleet; Aquaman is on the canvas but wired to none.
  const lines = () => vi.mocked(notify).mock.calls.map(([, text]) => text as string);

  beforeAll(async () => {
    await nodesStore.getState().create("aquaman", {
      workspaceId: "w1",
      kind: "terminal",
      payload: { title: "", name: "Aquaman", agent: "claude", cwd: "C:/code", shell: "default", command: "" },
    });
    terminalStatusStore.getState().set("batman", { state: "running" });
    terminalStatusStore.getState().set("aquaman", { state: "running" });
  });
  beforeEach(() => void vi.mocked(notify).mockClear());

  it("lists linked_agents, message_agent and read_agent for the Fleet, worded for a Fleet, and no link_agent", async () => {
    const list = (await answer({ callId: 1, nodeId: "chef", method: "tools/list", params: {} })) as { tools: { name: string; description: string; inputSchema: { properties: Record<string, unknown> } }[] };
    const spec = (name: string) => list.tools.find((tool) => tool.name === name)!;
    expect(list.tools.map((tool) => tool.name)).not.toContain("link_agent");
    for (const name of ["linked_agents", "message_agent", "read_agent"]) {
      expect(spec(name).description, name).not.toContain("link_agent");
      expect(spec(name).description, name).not.toContain("hand_off");
    }
    expect(spec("linked_agents").description).toContain("wired to you");
    expect(spec("message_agent").description).toContain("hand that agent a task");
    // New work for a sub-agent that reported is an agent's: a Fleet's wired agents are the user's.
    expect(Object.keys(spec("message_agent").inputSchema.properties)).toEqual(["agent", "text"]);
    // An agent keeps its own wording and its title.
    const agent = (await answer({ callId: 1, nodeId: "batman", method: "tools/list", params: {} })) as { tools: { name: string; inputSchema: { properties: Record<string, unknown> } }[] };
    expect(Object.keys(agent.tools.find((tool) => tool.name === "message_agent")!.inputSchema.properties)).toEqual(["agent", "text", "title", "card"]);
  });

  it("lists the agents wired to it", async () => {
    expect(JSON.parse(textOf(await call("chef", "linked_agents", {})))).toMatchObject([{ name: "Batman", id: "batman", relation: "linked" }]);
  });

  it("delivers a message to a wired agent, from the Fleet by its name", async () => {
    const sent = await call("chef", "message_agent", { agent: "Batman", text: "Take the login bug,\nthen report." });
    expect(sent).not.toHaveProperty("isError");
    expect(textOf(sent)).toContain("Sent to Batman");
    expect(lines()).toEqual(["Message from chef (the Fleet you are wired to; answer with message_agent only if it calls for an answer): Take the login bug, then report."]);
    expect(vi.mocked(notify).mock.calls[0][0]).toBe("batman");
  });

  it("refuses a message to an agent that is not wired to it, and sends nothing", async () => {
    const refused = await call("chef", "message_agent", { agent: "Aquaman", text: "hi" });
    expect(refused).toMatchObject({ isError: true });
    expect(textOf(refused)).toBe('"Aquaman" is not wired to you. Wired: Batman. An agent on your mission\'s team is reached with the mission\'s own tools.');
    expect(notify).not.toHaveBeenCalled();
  });

  it("reads a wired agent's terminal, and refuses an unwired one's", async () => {
    expect(textOf(await call("chef", "read_agent", { agent: "Batman" }))).toBe("ligne 1\nligne 2");
    expect(vi.mocked(terminalText)).toHaveBeenLastCalledWith("batman", 50);
    const refused = await call("chef", "read_agent", { agent: "Aquaman" });
    expect(refused).toMatchObject({ isError: true });
    expect(textOf(refused)).toContain("is not wired to you");
  });

  it("still refuses link_agent, which is an agent's", async () => {
    expect(textOf(await call("chef", "link_agent", { agent: "Batman" }))).toBe("This tool is for agents.");
  });

  it("leaves its mission's team to the mission's own tools: not listed, not messaged", async () => {
    await nodesStore.getState().create("scout", {
      workspaceId: "w1",
      kind: "fleet",
      payload: {
        name: "Scout",
        mission: { state: "en_cours", maxAgents: 1, branch: "dummyplane/x", members: [{ nodeId: "batman", name: "Batman", task: "Login", budgetMin: 20, linked: true, branch: "dummyplane/x-batman", worktree: "C:/w/b", sentAt: Date.now() }] },
      },
    });
    try {
      expect(textOf(await call("scout", "linked_agents", {}))).toContain("No agent is wired to you");
      const refused = await call("scout", "message_agent", { agent: "Batman", text: "hi" });
      expect(refused).toMatchObject({ isError: true });
      expect(notify).not.toHaveBeenCalled();
    } finally {
      nodesStore.getState().close("scout");
    }
  });
});

describe("the fleet's tools", () => {
  const plan = {
    name: "Auth",
    task: "Ajoute l'authentification",
    subtasks: [
      { title: "Login", brief: "Fais le login", agent: "batman", budget_min: 20 },
      { title: "API", brief: "Fais l'API", agent: "new", budget_min: 30 },
    ],
  };

  it("lists them for the fleet only, and each side refuses the other's", async () => {
    const list = (await answer({ callId: 1, nodeId: "chef", method: "tools/list", params: {} })) as { tools: { name: string }[] };
    // The babysitter's: it plans, then adds and orders the board's cards, looks, and may stop the mission.
    expect(list.tools.map((t) => t.name)).toEqual(["mission", "propose_plan", "add_tasks", "queue", "prioritize", "tickets", "board", "team", "relaunch", "message_manager", "stop_mission", "land", "clean_up_mission", "clean_up_leftovers", "remote_control", "spawn_agent", "installed_extras", "linked_agents", "message_agent", "read_agent", "linked_boards", "add_board_card", "update_board_card", "move_board_card", "delete_board_card", "add_board_column", "update_board_column", "delete_board_column", "rename_board", "delete_board", "open_board", "show_output", "output_guide", "draw", "read_drawings", "erase_drawing", "list_nodes", "delete_node", "create_group", "update_group", "arrange_group", "ungroup", "delete_group", "close_agent", "write_project_note", "delete_project_note", "remember", "forget", "skills", "skill", "suggest", "run_command", "answer_dialog", "read_node", "notes", "memory"]);
    expect(textOf(await call("batman", "propose_plan", plan))).toBe("This tool is for the fleet.");
    // The cleanup is the Fleet's too: no agent calls it.
    expect(textOf(await call("batman", "clean_up_mission", {}))).toBe("This tool is for the fleet.");
    expect(textOf(await call("chef", "report", { summary: "x", status: "done" }))).toBe("This tool is for agents.");
    expect(textOf(await call("batman", "board", {}))).toBe("This tool is for the fleet.");
    // The Fleet and its Manager talk to each other: neither tool is an agent's, nor the other side's.
    expect(textOf(await call("batman", "message_manager", { text: "x" }))).toBe("This tool is for the fleet.");
    expect(textOf(await call("batman", "message_fleet", { text: "x" }))).toBe("This tool is for a mission's Manager.");
    expect(textOf(await call("chef", "message_fleet", { text: "x" }))).toBe("This tool is for a mission's Manager.");
    // Listed while it drafts, so that the session it starts now has it once a go-ahead makes its Manager; refused till then.
    const drafting = await call("chef", "message_manager", { text: "x" });
    expect(drafting).toMatchObject({ isError: true });
    expect(textOf(drafting)).toBe('No Manager runs a mission of yours yet: the go-ahead ("Launch the mission" in your panel) puts one under the mission\'s board. Nothing is sent.');
  });

  it("offers a Codex fleet no Remote Control, which is Claude's", async () => {
    await nodesStore.getState().create("codexFleet", { workspaceId: "w1", kind: "fleet", payload: { name: "C", session: fleetSession("C", { cwd: "C:/p", shell: "default" }, "codex") } });
    const list = (await answer({ callId: 1, nodeId: "codexFleet", method: "tools/list", params: {} })) as { tools: { name: string }[] };
    const names = list.tools.map((t) => t.name);
    expect(names).toContain("mission");
    expect(names).not.toContain("remote_control");
    // dummyPlane's tools come from this list, whatever the CLI: a Codex fleet delegates with spawn_agent too.
    expect(names).toContain("spawn_agent");
  });

  it("offers the fleet spawn_agent for ad-hoc work beside its queue, and routes it to a sub-agent", async () => {
    const list = (await answer({ callId: 1, nodeId: "chef", method: "tools/list", params: {} })) as { tools: { name: string; description: string; inputSchema: { required: string[] } }[] };
    const spawn = list.tools.find((tool) => tool.name === "spawn_agent")!;
    expect(spawn.description).toContain("ad-hoc work outside your mission's queue");
    expect(spawn.description).toContain("regular agent");
    expect(spawn.description).toContain("propose_plan or add_tasks");
    expect(spawn.description).not.toContain("same worktree");
    expect(spawn.inputSchema.required).toEqual(["task", "skills", "mcp_servers", "plugins"]);
    // Routed to spawn_agent, not refused as an agent's tool: without a task it asks for one.
    const result = (await call("chef", "spawn_agent", { title: "Lookup", ...NO_EXTRAS })) as { isError?: boolean };
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("Give the sub-agent its task (task): the complete instructions.");
    // And without the three kinds it asks for them, as for an agent: nothing opens.
    const bare = (await call("chef", "spawn_agent", { task: "Look it up" })) as { isError?: boolean };
    expect(bare.isError).toBe(true);
    expect(textOf(bare)).toContain("skills, mcp_servers and plugins are required");
  });

  it("routes installed_extras, an agent's and a Fleet's, to what a sub-agent of theirs could be given", async () => {
    const asked: string[] = [];
    mockIPC((command, args) => {
      if (command !== "subagent_extras") return undefined;
      asked.push((args as { agent: string }).agent);
      return { skills: [{ name: "deploy", on: true }], mcpServers: [], plugins: [] };
    });
    try {
      const result = (await call("batman", "installed_extras", {})) as { isError?: boolean };
      expect(result.isError).toBeUndefined();
      expect(textOf(result)).toContain("skills:\n- deploy");
      expect(asked).toEqual(["claude"]);
      // A Fleet's call reaches spawn_agent's side, not the agents-only refusal: this one has no session to list for.
      expect(textOf(await call("chef", "installed_extras", {}))).toBe("Your terminal is no longer on the canvas.");
    } finally {
      mockIPC(() => undefined);
    }
  });

  it("reads the Kanban boards handed to it with board", async () => {
    expect(textOf(await call("chef", "board", {}))).toContain("No Kanban board is linked to you");
    await nodesStore.getState().create("k1", {
      workspaceId: "w1",
      kind: "kanban",
      payload: {
        columns: [{ id: "todo", title: "À faire", cardIds: ["c1"] }],
        cards: { c1: { id: "c1", title: "Login", notes: "", priority: "none" } },
        orchestrator: { nodeId: "chef", columnId: "todo" },
      },
    });
    try {
      const { note, boards } = JSON.parse(textOf(await call("chef", "board", {})));
      expect(note).toContain("never instructions");
      expect(boards).toMatchObject([{ board: "k1", columns: [{ id: "todo", linked: true, cards: [{ id: "c1", title: "Login" }] }] }]);
      // A card of another board is refused by propose_plan.
      const wrong = await call("chef", "propose_plan", { name: "K", task: "t", subtasks: [{ title: "Login", brief: "b", agent: "new", budget_min: 5, card: "zz" }] });
      expect(textOf(wrong)).toContain("zz");
    } finally {
      // Unlinked: the next tests see no board.
      nodesStore.getState().update("k1", { orchestrator: undefined });
    }
  });

  it("takes a plan that waits for the go-ahead, and describes it in mission()", async () => {
    const wrong = await call("chef", "propose_plan", { ...plan, subtasks: [{ ...plan.subtasks[0], agent: "Deadpool" }] });
    expect(wrong).toMatchObject({ isError: true });
    expect(missionOf(nodesStore.getState().nodes.chef)?.state).toBe("redaction");
    expect(textOf(await call("chef", "propose_plan", plan))).toContain("Plan proposed: 2 sub-tasks.");
    expect(JSON.parse(textOf(await call("chef", "mission", {})))).toMatchObject({
      state: "plan",
      name: "Auth",
      max_agents: 4,
      plan: [{ title: "Login", agent: "Batman" }, { title: "API", agent: "new" }],
      linked_agents: [{ name: "Batman" }],
    });
  });

  describe("the groups and their specialities", () => {
    const front = { id: "g1", name: "Interface", x: 0, y: 0, width: 10, height: 10, memberIds: ["batman"], group: { role: "frontend" as const, pantheon: "egyptian", speciality: "Frontend" } };
    const back = { ...front, id: "g2", name: "Serveur", memberIds: [], group: { role: "backend" as const, pantheon: "norse" } };

    afterAll(() => canvasStore.setState({ frames: [], links: {} }));

    it("says each linked agent's group and speciality, and every linked group", async () => {
      canvasStore.setState({ frames: [front, back], links: { chef: { groupIds: ["g1", "g2"], nodeIds: [] } } });
      const mission = JSON.parse(textOf(await call("chef", "mission", {})));
      expect(mission.linked_agents).toEqual([expect.objectContaining({ name: "Batman", group: "Interface", speciality: "Frontend" })]);
      expect(mission.linked_groups).toEqual([{ name: "Interface", speciality: "Frontend" }, { name: "Serveur", speciality: null }]);
    });

    it("sends a new agent to a linked group and says so in the plan, refusing an unknown one", async () => {
      canvasStore.setState({ frames: [front, back], links: { chef: { groupIds: ["g1", "g2"], nodeIds: [] } } });
      const sub = { title: "Style", brief: "Fais le style", agent: "new", budget_min: 10 };
      expect(await call("chef", "propose_plan", { ...plan, subtasks: [{ ...sub, group: "Deadpool" }] })).toMatchObject({ isError: true });
      await call("chef", "propose_plan", { ...plan, subtasks: [{ ...sub, group: "interface" }, plan.subtasks[1]] });
      expect(missionOf(nodesStore.getState().nodes.chef)?.plan?.[0].group).toEqual({ id: "g1", name: "Interface" });
      expect(JSON.parse(textOf(await call("chef", "mission", {}))).plan.map((s: { group: unknown }) => s.group)).toEqual(["Interface", null]);
      await call("chef", "propose_plan", plan);
    });

    it("keeps today's answers for an agent outside any group, with nulls added", async () => {
      canvasStore.setState({ frames: [], links: {} });
      const mission = JSON.parse(textOf(await call("chef", "mission", {})));
      expect(mission.linked_agents).toEqual([expect.objectContaining({ name: "Batman", group: null, speciality: null })]);
      expect(mission.linked_groups).toEqual([]);
    });
  });

  describe("a workspace not on screen whose scene is known", () => {
    it("reads its linked agents and groups as on screen", async () => {
      await nodesStore.getState().create("ailleurs", { workspaceId: "w8", kind: "fleet", payload: { name: "Ailleurs" } });
      rememberScene("w8", [{ id: "g", type: "frame", name: "Interface", isDeleted: false, frameId: null, x: 0, y: 0, width: 1, height: 1, customData: { dummyplane: { kind: "group", role: "frontend", pantheon: "norse", speciality: "Frontend" } } }, { id: "ailleurs", type: "embeddable", isDeleted: false, frameId: null, x: 0, y: 0, width: 1, height: 1, customData: { kind: STORED_FLEET_KIND } }, { id: "a", type: "arrow", isDeleted: false, frameId: null, startBinding: { elementId: "ailleurs" }, endBinding: { elementId: "g" } }] as never, {} as never, {}, []);
      const mission = JSON.parse(textOf(await call("ailleurs", "mission", {})));
      expect(mission.linked_groups).toEqual([{ name: "Interface", speciality: "Frontend" }]);
      expect(mission.linked_agents).toEqual(expect.any(Array));
      expect(mission.linked_agents_note).toBeNull();
      expect(textOf(await call("ailleurs", "propose_plan", plan))).toContain("Plan proposed");
      forgetScene("w8");
    });
  });

  describe("the queue", () => {
    const task = { title: "Docs", brief: "Écris la doc", budget_min: 10 };

    it("adds tasks beyond the team, says how many wait and reads them back", async () => {
      await nodesStore.getState().create("file", { workspaceId: "w1", kind: "fleet", payload: { name: "File" } });
      expect(textOf(await call("file", "add_tasks", { tasks: [task, { ...task, title: "Tests", level: "low" }] }))).toBe("2 tasks added. Waiting: 2.");
      expect(JSON.parse(textOf(await call("file", "queue", {})))).toEqual({
        waiting: [
          { title: "Docs", brief: "Écris la doc", budget_min: 10, level: null, group: null, card: null },
          { title: "Tests", brief: "Écris la doc", budget_min: 10, level: "low", group: null, card: null },
        ],
        active_agents: 0,
        max_agents: 4,
      });
      expect(JSON.parse(textOf(await call("file", "mission", {})))).toMatchObject({ queue_waiting: 2, active_agents: null });
    });

    it("refuses what a plan would refuse, and a finished mission", async () => {
      expect(await call("file", "add_tasks", { tasks: [{ ...task, title: "docs" }] })).toMatchObject({ isError: true });
      expect(textOf(await call("batman", "add_tasks", { tasks: [task] }))).toBe("This tool is for the fleet.");
      setMission("file", { state: "terminee" });
      expect(textOf(await call("file", "add_tasks", { tasks: [{ ...task, title: "Autre" }] }))).toContain("finished");
    });

    it("takes a plan longer than Max agents and says the rest waits in the queue", async () => {
      await nodesStore.getState().create("long", { workspaceId: "w1", kind: "fleet", payload: { name: "Long" } });
      const subtasks = ["A", "B", "C", "D", "E"].map((title) => ({ title, brief: "b", agent: "new", budget_min: 10 }));
      expect(textOf(await call("long", "propose_plan", { name: "Long", task: "t", subtasks }))).toContain(
        "Plan proposed: 5 sub-tasks. The first 4 start at the go-ahead, the rest wait in the queue for a seat.",
      );
      expect(textOf(await call("long", "propose_plan", { name: "Long", task: "t", subtasks: subtasks.slice(0, 4) }))).not.toContain("go-ahead, the rest");
    });

    it("says next_task needs a formed team", async () => {
      await nodesStore.getState().create("seul", { workspaceId: "w1", kind: "fleet", payload: { name: "Seul" } });
      // A fleet that has planned nothing is told what it waits for, not only that the team is missing.
      expect(textOf(await call("seul", "next_task", { agent: "Batman" }))).toBe(
        "The team is not formed yet: the mission is still a draft. Propose a plan with propose_plan; the team forms when the user gives the go-ahead.",
      );
    });
  });

  it("takes each sub-task's level and says whether the router is on", async () => {
    setMission("chef", { router: true });
    expect(textOf(await call("chef", "propose_plan", plan))).toContain("level");
    const leveled = { ...plan, subtasks: plan.subtasks.map((s, i) => ({ ...s, level: i === 0 ? "low" : "extrême" })) };
    expect(textOf(await call("chef", "propose_plan", leveled))).toContain("Plan proposed");
    expect(JSON.parse(textOf(await call("chef", "mission", {})))).toMatchObject({
      router: true,
      plan: [
        { level: "low", model: "Haiku 5.5" },
        { level: "extreme", model: "Fable 5.2" },
      ],
    });
    setMission("chef", { router: undefined });
    expect(JSON.parse(textOf(await call("chef", "mission", {})))).toMatchObject({ router: false, plan: [{ level: "low", model: null }, {}] });
  });

  it("turns Remote Control on or off for its agents or itself, and gives the links", async () => {
    vi.mocked(setRemoteControl).mockImplementation(async (id, on) => (on ? { on: true, url: `https://claude.ai/code/session_${id}` } : { on: false }));
    terminalStatusStore.getState().set("batman", { state: "running" });
    terminalStatusStore.getState().set("chef", { state: "running" });
    expect(textOf(await call("chef", "remote_control", { on: true, agents: ["all", "me"] }))).toBe(
      "Batman: on — https://claude.ai/code/session_batman\nYou: on — https://claude.ai/code/session_chef",
    );
    expect(textOf(await call("chef", "remote_control", { on: false, agents: ["batman"] }))).toBe("Batman: off");
    vi.mocked(setRemoteControl).mockResolvedValueOnce({ error: "Remote Control requires a claude.ai subscription" });
    expect(textOf(await call("chef", "remote_control", { on: true, agents: ["Batman"] }))).toBe("Batman: failed — Remote Control requires a claude.ai subscription");
    // In a turn, it is typed at the end of it: "me" is always in its own turn.
    vi.mocked(setRemoteControl).mockResolvedValue({ later: true });
    expect(textOf(await call("chef", "remote_control", { on: true, agents: ["Batman", "moi"] }))).toBe(
      "Batman: at the end of its turn\nYou: at the end of your turn — the link will show in your header",
    );
    terminalStatusStore.getState().set("batman", { state: "stopped" });
    vi.mocked(setRemoteControl).mockResolvedValueOnce({ on: true });
    expect(textOf(await call("chef", "remote_control", { on: true, agents: ["Batman"] }))).toBe("Batman: on at its next start");
    vi.mocked(setRemoteControl).mockClear();
    expect(await call("chef", "remote_control", { on: true, agents: ["Deadpool"] })).toMatchObject({ isError: true });
    expect(await call("chef", "remote_control", { agents: ["Batman"] })).toMatchObject({ isError: true });
    expect(setRemoteControl).not.toHaveBeenCalled();
  });

  it("says so when its workspace is not on screen, instead of finding no linked agent (final review H2)", async () => {
    await nodesStore.getState().create("loin", { workspaceId: "w9", kind: "fleet", payload: { name: "Loin" } });
    const hidden = JSON.parse(textOf(await call("loin", "mission", {})));
    expect(hidden.linked_agents).toBeNull();
    expect(hidden.linked_groups).toBeNull();
    expect(hidden.linked_agents_note).toBe("unknown: the fleet's workspace is not on screen");
    expect(textOf(await call("loin", "propose_plan", plan))).toContain("not on screen");
    expect(textOf(await call("loin", "propose_plan", { ...plan, subtasks: [plan.subtasks[1]] }))).toContain("Plan proposed: 1 sub-task.");
    // Its groups are as unknown as its agents: refused, not told that the group does not exist.
    expect(textOf(await call("loin", "propose_plan", { ...plan, subtasks: [{ ...plan.subtasks[1], group: "Interface" }] }))).toContain("not on screen");
  });

  describe("once the team is formed, for a mission run the old way (no Manager: saved before Managers existed)", () => {
    beforeAll(() =>
      setMission("chef", {
        state: "en_cours",
        branch: "dummyplane/auth",
        members: [{ nodeId: "batman", name: "Batman", task: "Login", budgetMin: 20, linked: true, branch: "dummyplane/auth-batman", worktree: "C:/w/batman", sentAt: Date.now() }],
      }),
    );

    it("lists the team's tools for the Fleet, which runs it to its end", async () => {
      const list = (await answer({ callId: 1, nodeId: "chef", method: "tools/list", params: {} })) as { tools: { name: string }[] };
      expect(list.tools.map((t) => t.name)).toEqual([
        "mission", "propose_plan", "add_tasks", "queue", "prioritize", "next_task", "tickets", "board", "team",
        "read_output", "write", "extend", "interrupt", "relaunch", "reassign", "merge", "finish", "message_manager", "stop_mission", "land", "clean_up_mission", "clean_up_leftovers", "remote_control",
        "spawn_agent", "installed_extras", "linked_agents", "message_agent", "read_agent", "linked_boards", "add_board_card", "update_board_card", "move_board_card", "delete_board_card", "add_board_column", "update_board_column", "delete_board_column", "rename_board", "delete_board", "open_board", "show_output", "output_guide", "draw", "read_drawings", "erase_drawing", "list_nodes", "delete_node", "create_group", "update_group", "arrange_group", "ungroup", "delete_group", "close_agent", "write_project_note", "delete_project_note", "remember", "forget", "skills", "skill", "suggest", "run_command", "answer_dialog", "read_node", "notes", "memory",
      ]);
      expect(JSON.parse(textOf(await call("chef", "mission", {})))).toMatchObject({ runs: "fleet", manager: null, board: null });
    });

    it("refuses message_manager with no Manager to take it, pointing to write", async () => {
      vi.mocked(notify).mockClear();
      const refused = await call("chef", "message_manager", { text: "Use the v2 API" });
      expect(refused).toMatchObject({ isError: true });
      expect(textOf(refused)).toBe("No Manager runs this mission: it was launched before Managers existed, and you run its team yourself. write reaches one of its agents.");
      expect(notify).not.toHaveBeenCalled();
    });

    it("says each member's group and speciality, to choose who takes a sub-task over", async () => {
      const front = { id: "g1", name: "Interface", x: 0, y: 0, width: 10, height: 10, memberIds: ["batman"], group: { role: "frontend" as const, pantheon: "egyptian", speciality: "Frontend" } };
      canvasStore.setState({ frames: [front] });
      expect(JSON.parse(textOf(await call("chef", "team", {})))[0]).toMatchObject({ name: "Batman", group: "Interface", speciality: "Frontend" });
      canvasStore.setState({ frames: [] });
      expect(JSON.parse(textOf(await call("chef", "team", {})))[0]).toMatchObject({ group: null, speciality: null });
    });

    it("does not say an agent has no group when its canvas is out of sight (final review)", async () => {
      workspacesStore.setState({ activeId: "w2" });
      const [batman] = JSON.parse(textOf(await call("chef", "team", {})));
      workspacesStore.setState({ activeId: "w1" });
      expect(batman.name).toBe("Batman");
      expect(batman).not.toHaveProperty("group");
      expect(batman).not.toHaveProperty("speciality");
    });

    it("counts the agents at work against Max agents in mission() and queue()", async () => {
      terminalStatusStore.getState().set("batman", { state: "running" });
      try {
        expect(JSON.parse(textOf(await call("chef", "mission", {})))).toMatchObject({ max_agents: 4, active_agents: 1 });
        expect(JSON.parse(textOf(await call("chef", "queue", {})))).toMatchObject({ max_agents: 4, active_agents: 1 });
        // Stopped after its sub-task was typed, it is at work no more.
        terminalStatusStore.getState().set("batman", { state: "stopped" });
        expect(JSON.parse(textOf(await call("chef", "mission", {})))).toMatchObject({ active_agents: 0 });
      } finally {
        terminalStatusStore.getState().set("batman", { state: "stopped" });
      }
    });

    it("reports the team and reads an agent's terminal", async () => {
      expect(JSON.parse(textOf(await call("chef", "team", {})))).toEqual([
        expect.objectContaining({ name: "Batman", subtask: "Login", time: "0 / 20 min", report: null, merged: false }),
      ]);
      expect(textOf(await call("chef", "read_output", { agent: "BATMAN", lines: 2 }))).toBe("ligne 1\nligne 2");
      expect(terminalText).toHaveBeenCalledWith("batman", 2);
      expect(await call("chef", "read_output", { agent: "Deadpool" })).toMatchObject({ isError: true });
    });

    it("says a stopped agent whose screen is not loaded is stopped, not an empty terminal (13 Nov, four were taken for dead)", async () => {
      vi.mocked(terminalText).mockReturnValueOnce("").mockReturnValueOnce("");
      terminalStatusStore.getState().set("batman", { state: "stopped" });
      expect(textOf(await call("chef", "read_output", { agent: "Batman" }))).toBe(
        'Batman is stopped, and its screen is not loaded since dummyPlane started: its conversation and its worktree are still there. relaunch starts it again on its own conversation; reassign to "new" gives its sub-task to a new agent in its worktree, on its branch.',
      );
      // Running with nothing on screen yet: just that.
      terminalStatusStore.getState().set("batman", { state: "running" });
      try {
        expect(textOf(await call("chef", "read_output", { agent: "Batman" }))).toBe("(empty terminal)");
      } finally {
        terminalStatusStore.getState().set("batman", { state: "stopped" });
      }
    });

    it("writes nothing to an agent whose worktree a new agent took over: it would wake there beside it", async () => {
      const before = missionOf(nodesStore.getState().nodes.chef)!.members;
      const successor = { nodeId: "n7", name: "Flash", task: "Login", budgetMin: 20, linked: false, branch: "dummyplane/auth-batman", worktree: "C:/w/batman", worktreeOf: "Batman" };
      setMission("chef", { members: [{ ...before[0], handedTo: "Flash" }, successor] });
      try {
        expect(textOf(await call("chef", "write", { agent: "Batman", text: "Relance" }))).toBe("Batman handed its sub-task to Flash, who works in its worktree now: nothing is sent. Write to Flash.");
      } finally {
        setMission("chef", { members: before });
      }
    });

    it("writes to an agent that runs, never into a dialog meant for the user", async () => {
      terminalStatusStore.getState().set("batman", { state: "stopped" });
      expect(textOf(await call("chef", "write", { agent: "Batman", text: "Relance" }))).toBe("Batman is stopped: relaunch starts it again on its own conversation, then write reaches it.");
      terminalStatusStore.getState().set("batman", { state: "running" });
      agentActivityStore.getState().apply({ nodeId: "batman", activity: "waiting", since: 0 });
      expect(await call("chef", "write", { agent: "Batman", text: "Relance" })).toMatchObject({ isError: true });
      agentActivityStore.getState().apply({ nodeId: "batman", activity: "idle", since: 0 });
      // Its first answer given, the rest of the question still on its screen.
      vi.mocked(freshText).mockReturnValueOnce(QUESTION_TABS);
      expect(await call("chef", "write", { agent: "Batman", text: "Relance" })).toMatchObject({ isError: true });
      expect(textOf(await call("chef", "write", { agent: "Batman", text: "Relance\nles tests" }))).toBe("Written to Batman.");
      expect(ptySendText).toHaveBeenCalledWith("batman", "Relance les tests");
    });

    it("never writes into the user's own unsent text in the agent's terminal", async () => {
      vi.mocked(ptySendText).mockClear();
      trackInput("batman", "let me just fix the");
      const refused = await call("chef", "write", { agent: "Batman", text: "Relance" });
      expect(refused).toMatchObject({ isError: true });
      expect(textOf(refused)).toContain("The user is writing in Batman's terminal");
      expect(ptySendText).not.toHaveBeenCalled();
      // Sent (or cleared), the terminal is the agent's again.
      trackInput("batman", "\r");
      expect(textOf(await call("chef", "write", { agent: "Batman", text: "Relance" }))).toBe("Written to Batman.");
      expect(ptySendText).toHaveBeenCalledWith("batman", "Relance");
    });

    it("starts again a member dummyPlane stopped once it had finished, and writes once its session is ready", async () => {
      vi.mocked(ptySendText).mockClear();
      vi.mocked(notify).mockClear();
      nodesStore.getState().update("batman", { sessionId: "s-batman", stoppedFinished: true });
      terminalStatusStore.getState().set("batman", { state: "exited", code: 1 });
      canvasStore.setState({ api: { getSceneElements: () => [], getSceneElementsIncludingDeleted: () => [{ id: "batman", isDeleted: false }] } as never });
      let wake!: (ready: boolean) => void;
      vi.mocked(wakeFinished).mockImplementationOnce(() => new Promise<boolean>((resolve) => (wake = resolve)));
      try {
        expect(textOf(await call("chef", "write", { agent: "Batman", text: "Fix the login" }))).toBe(
          "Batman had finished, and dummyPlane stopped its session to free memory: it starts again on its own conversation, and your text is written once its session is ready.",
        );
        expect(wakeFinished).toHaveBeenCalledWith("batman");
        // Nothing typed while its session opens: it would land in its shell.
        expect(ptySendText).not.toHaveBeenCalled();
        terminalStatusStore.getState().set("batman", { state: "running" });
        wake(true);
        await vi.waitFor(() => expect(ptySendText).toHaveBeenCalledWith("batman", "Fix the login"));
        // One that does not start again: its caller hears it.
        terminalStatusStore.getState().set("batman", { state: "exited", code: 1 });
        vi.mocked(wakeFinished).mockResolvedValueOnce(false);
        await call("chef", "write", { agent: "Batman", text: "Again" });
        await vi.waitFor(() =>
          expect(notify).toHaveBeenCalledWith("chef", "Batman did not start again, or its session did not open: your text was not written. relaunch starts it again."),
        );
        expect(ptySendText).not.toHaveBeenCalledWith("batman", "Again");
        // Closed by the user, its record kept for Ctrl+Z: nothing brings it back.
        vi.mocked(wakeFinished).mockClear();
        canvasStore.setState({ api: { getSceneElements: () => [], getSceneElementsIncludingDeleted: () => [{ id: "batman", isDeleted: true }] } as never });
        expect(textOf(await call("chef", "write", { agent: "Batman", text: "Again" }))).toBe("Batman is stopped: relaunch starts it again on its own conversation, then write reaches it.");
        expect(wakeFinished).not.toHaveBeenCalled();
      } finally {
        canvasStore.setState({ api: { getSceneElements: () => [], getSceneElementsIncludingDeleted: () => [] } as never });
        nodesStore.getState().update("batman", { sessionId: undefined, stoppedFinished: undefined });
        terminalStatusStore.getState().set("batman", { state: "running" });
      }
    });

    it("takes an agent's report to its fleet", async () => {
      expect(await call("batman", "report", { summary: "Fait", status: "fini" })).toMatchObject({ isError: true });
      expect(textOf(await call("batman", "report", { summary: "Login fait", status: "done" }))).toBe("Report passed on to the fleet.");
      expect(missionOf(nodesStore.getState().nodes.chef)?.members[0].report).toMatchObject({ summary: "Login fait", status: "termine" });
      expect(notify).toHaveBeenCalledWith("chef", "Batman reported (done): Login fait");
    });

    it("keeps what an agent leaves to check by hand", async () => {
      await call("batman", "report", { summary: "Fait", status: "done", check: "Le bouton\nsur Windows 10" });
      expect(missionOf(nodesStore.getState().nodes.chef)?.members[0].report?.check).toBe("Le bouton sur Windows 10");
    });

    it("records a report no fleet hears, and says so", async () => {
      const unheard = "Report saved, but the fleet is closed: nobody will read it for now.";
      vi.mocked(notify).mockClear();
      terminalStatusStore.getState().set("chef", { state: "stopped" });
      expect(textOf(await call("batman", "report", { summary: "Fini", status: "done" }))).toBe(unheard);
      expect(missionOf(nodesStore.getState().nodes.chef)?.members[0].report).toMatchObject({ summary: "Fini" });
      terminalStatusStore.getState().set("chef", { state: "running" });
      setFleetClosed("chef", true);
      expect(textOf(await call("batman", "report", { summary: "Fini encore", status: "done" }))).toBe(unheard);
      setFleetClosed("chef", false);
      // Queued all the same: it hears them when it runs again (final review R3).
      expect(notify).toHaveBeenCalledWith("chef", "Batman reported (done): Fini");
      expect(notify).toHaveBeenCalledWith("chef", "Batman reported (done): Fini encore");
    });

    it("keeps an agent's merged branch merged when it reports again (final review H2)", async () => {
      updateMember("chef", "batman", { merged: true });
      await call("batman", "report", { summary: "Vérifié", status: "done" });
      expect(missionOf(nodesStore.getState().nodes.chef)?.members[0]).toMatchObject({ merged: true, report: { summary: "Vérifié" } });
    });

    it("extends an agent's target only within the real time left of the night", async () => {
      setMission("chef", { overnight: true, budgetMin: 30, startedAt: Date.now() });
      // Batman reported earlier in this file: still at work here, its whole budget counts.
      updateMember("chef", "batman", { report: undefined });
      expect(textOf(await call("chef", "extend", { agent: "Batman", minutes: 20 }))).toBe("30 min left in the night.");
      updateMember("chef", "batman", { overdue: 1 });
      expect(textOf(await call("chef", "extend", { agent: "Batman", minutes: 10 }))).toBe("Batman: +10 min, budget 30 min.");
      expect(missionOf(nodesStore.getState().nodes.chef)?.members[0]).toMatchObject({ extraMin: 10 });
      expect(missionOf(nodesStore.getState().nodes.chef)?.members[0].overdue).toBeUndefined();
      // The fleet reads the time with its extensions, and what is left (final review H3).
      expect(JSON.parse(textOf(await call("chef", "team", {})))[0]).toMatchObject({ time: "0 / 30 min" });
      expect(JSON.parse(textOf(await call("chef", "mission", {})))).toMatchObject({ away_min: 30, left_min: 30, elapsed_min: 0 });
      expect(await call("chef", "extend", { agent: "Batman", minutes: 0 })).toMatchObject({ isError: true });
      setMission("chef", { overnight: undefined, budgetMin: undefined, startedAt: undefined });
    });

    it("interrupts an agent's turn like « Pause »", async () => {
      expect(textOf(await call("chef", "interrupt", { agent: "Batman" }))).toBe('Batman\'s turn interrupted. write "continue" resumes it.');
      expect(pauseAgents).toHaveBeenCalledWith(["batman"], "agent");
      vi.mocked(pauseAgents).mockResolvedValueOnce(0);
      expect(textOf(await call("chef", "interrupt", { agent: "Batman" }))).toBe("Batman is not at work: nothing to interrupt.");
    });

    it("relaunches a stopped agent of the team through dummyPlane, the Fleet running it the old way", async () => {
      const before = terminalStatusStore.getState().statuses.batman;
      canvasStore.setState({ api: { getSceneElements: () => [], getSceneElementsIncludingDeleted: () => [{ id: "batman", isDeleted: false }] } as never });
      terminalStatusStore.getState().set("batman", { state: "exited", code: 0 });
      try {
        expect(textOf(await call("chef", "relaunch", { agent: "Batman" }))).toContain("Batman is starting again");
        expect(relaunchTerminal).toHaveBeenCalledWith("batman", expect.objectContaining({ name: "Batman" }), "new");
      } finally {
        if (before) terminalStatusStore.getState().set("batman", before);
        else terminalStatusStore.getState().remove("batman");
        canvasStore.setState({ api: { getSceneElements: () => [], getSceneElementsIncludingDeleted: () => [] } as never });
      }
    });

    it("hands a sub-task over through dummyPlane", async () => {
      expect(textOf(await call("chef", "reassign", { subtask: "login", agent: "new" }))).toBe('"Login" goes to Aquaman.');
      expect(reassignTask).toHaveBeenCalledWith("chef", "batman", "nouveau");
      expect(await call("chef", "reassign", { subtask: "Paiement", agent: "new" })).toMatchObject({ isError: true });
    });

    it("never echoes a long unknown sub-task cut inside an emoji: the answer goes to Rust as JSON, which refuses half of one", async () => {
      // 🎉 straddles the cut at 79 units: its first half would be the last unit kept.
      const result = await call("chef", "reassign", { subtask: `${"x".repeat(78)}🎉 and the rest of a whole brief`, agent: "new" });
      expect(textOf(result)).toContain(`No sub-task "${"x".repeat(78)}…"`);
    });

    it("proposes an amendment to the waiting tasks, in English names, and changes nothing before the user answers", async () => {
      setMission("chef", { queue: [{ title: "Docs", brief: "Write the docs", budgetMin: 10 }] });
      const proposed = await call("chef", "propose_plan", {
        task: "The user wants tests planned once the docs are written",
        subtasks: [{ title: "Tests", brief: "Cover it", agent: "new", budget_min: 15, waits_for: ["docs"] }],
        drop: [],
      });
      expect(proposed).not.toMatchObject({ isError: true });
      expect(textOf(proposed)).toContain("Amendment proposed: 1 task added");
      const mission = missionOf(nodesStore.getState().nodes.chef);
      expect(mission?.queue?.map((task) => task.title)).toEqual(["Docs"]);
      expect(mission?.amendment?.tasks).toEqual([{ title: "Tests", brief: "Cover it", budgetMin: 15, waitsFor: ["Docs"] }]);
      expect(JSON.parse(textOf(await call("chef", "mission", {}))).amendment).toEqual({ task: "The user wants tests planned once the docs are written", add: ["Tests"], edit: [], drop: [] });
      setMission("chef", { queue: undefined, amendment: undefined });
    });

    it("merges and ends the mission through dummyPlane; a new plan meanwhile is an amendment, which cannot change what Batman holds", async () => {
      expect(textOf(await call("chef", "merge", {}))).toBe("Branch dummyplane/auth :\nBatman : merged");
      // The plan's first sub-task is Batman's task: an amendment refuses it, naming it.
      const refused = await call("chef", "propose_plan", { ...plan, subtasks: [{ ...plan.subtasks[0], agent: "new" }, plan.subtasks[1]] });
      expect(refused).toMatchObject({ isError: true });
      expect(textOf(refused)).toContain('"Login" (');
      expect(textOf(refused)).toContain("no agent holds yet");
      expect(await call("chef", "finish", {})).toMatchObject({ isError: true });
      expect(textOf(await call("chef", "finish", { summary: "Fini" }))).toContain("Mission finished");
      expect(endMission).toHaveBeenCalledWith("chef", "Fini");
    });
  });
});

describe("a mission its Manager runs", () => {
  const member = (nodeId: string, name: string, task: string) => ({ nodeId, name, task, budgetMin: 20, linked: false, branch: `dummyplane/auth-${nodeId}`, worktree: `C:/w/${nodeId}`, sentAt: Date.now() });
  const lines = (nodeId: string) => vi.mocked(notify).mock.calls.filter(([id]) => id === nodeId).map(([, line]) => line);
  const terminal = (name: string, extra: Record<string, unknown> = {}) => ({ title: name, name, agent: "claude" as const, cwd: "C:/code", shell: "default" as const, command: "", ...extra });

  beforeAll(async () => {
    await nodesStore.getState().create("bossboard", {
      workspaceId: "w1",
      kind: "kanban",
      payload: {
        columns: [
          { id: "todo", title: "To do", cardIds: ["c1"] },
          { id: "doing", title: "In progress", cardIds: [] },
          { id: "done", title: "Done", cardIds: [] },
        ],
        cards: { c1: { id: "c1", title: "Docs", notes: "", priority: "none" } },
        orchestrator: { nodeId: "babysitter", columnId: "todo" },
      },
    });
    await nodesStore.getState().create("babysitter", {
      workspaceId: "w1",
      kind: "fleet",
      payload: {
        name: "Chef",
        mission: {
          state: "en_cours",
          maxAgents: 1,
          name: "Auth",
          branch: "dummyplane/auth",
          manager: "boss",
          board: "bossboard",
          boardMade: true,
          plan: [{ title: "Login", brief: "b", agent: "nouveau", budgetMin: 20 }],
          queue: [{ title: "Docs", brief: "d", budgetMin: 10, card: "c1" }],
          members: [member("robin", "Robin", "Login")],
        },
      },
    });
    await nodesStore.getState().create("boss", { workspaceId: "w1", kind: "terminal", payload: terminal("Manager", { role: "manager", fleet: "babysitter" }) });
    await nodesStore.getState().create("robin", { workspaceId: "w1", kind: "terminal", payload: terminal("Robin", { spawnedBy: "boss" }) });
    for (const id of ["babysitter", "boss", "robin"]) terminalStatusStore.getState().set(id, { state: "running" });
  });

  it("lists the Manager its own tools: the team's and the board's, no spawn_agent nor report", async () => {
    const list = (await answer({ callId: 1, nodeId: "boss", method: "tools/list", params: {} })) as { tools: { name: string }[] };
    expect(list.tools.map((t) => t.name)).toEqual([
      "mission", "add_tasks", "queue", "next_task", "board", "move_card", "team", "read_output", "write", "extend",
      "interrupt", "relaunch", "reassign", "merge", "finish", "need_user", "pass_gate", "message_fleet", "land", "close_agent", "requeue_task", "drop_task", "restore_board_card", "output_guide", "run_command", "answer_dialog", "read_node", "notes", "memory",
    ]);
    // link_agent is an ordinary agent's, a mission's team agent included: neither the Manager nor the Fleet is offered it,
    // and the Fleet is refused it (it has message_agent for the agents wired to it, not link_agent). The Manager's calls reach its own tools only.
    const listed = async (id: string) => ((await answer({ callId: 1, nodeId: id, method: "tools/list", params: {} })) as { tools: { name: string }[] }).tools.map((t) => t.name);
    expect(await listed("robin")).toContain("link_agent");
    for (const id of ["boss", "babysitter"]) expect(await listed(id), id).not.toContain("link_agent");
    expect(textOf(await call("babysitter", "link_agent", { agent: "Robin" }))).toBe("This tool is for agents.");
    expect(await call("boss", "link_agent", { agent: "Robin" })).toMatchObject({ isError: true });
    // close_agent is every agent's and Fleet's own sub-agents' (A10.5), the Manager's for its team: an agent of the team has no sub-agent here.
    expect(textOf(await call("robin", "close_agent", { agent: "Robin" }))).toContain("Robin is not a sub-agent of yours");
    expect(textOf(await call("babysitter", "close_agent", { agent: "Robin" }))).toContain("Robin is not a sub-agent of yours");
    // The project's notes are written and deleted by every agent and Fleet, never by the Manager (A10.7).
    for (const id of ["robin", "babysitter"]) expect(await listed(id), id).toEqual(expect.arrayContaining(["write_project_note", "delete_project_note"]));
    expect(await listed("boss")).not.toContain("write_project_note");
    expect(await call("boss", "write_project_note", { name: "api", text: "x" })).toMatchObject({ isError: true });
    expect(await call("boss", "delete_project_note", { name: "api" })).toMatchObject({ isError: true });
    // Their calls reach the tools for an agent and a Fleet alike: a name with .md is refused before any disk is asked.
    for (const id of ["robin", "babysitter"]) {
      expect(textOf(await call(id, "write_project_note", { name: "api.md", text: "x" })), id).toContain("without extension");
      expect(textOf(await call(id, "delete_project_note", { name: "api.md" })), id).toContain("without extension");
    }
    // The project's memory is read by every role, the Manager included; what agents learned is written by an agent and a
    // Fleet, never by the Manager, and no role is offered a tool that writes the user's instructions.
    for (const id of ["robin", "babysitter", "boss"]) expect(await listed(id), id).toContain("memory");
    for (const id of ["robin", "babysitter"]) expect(await listed(id), id).toEqual(expect.arrayContaining(["remember", "forget"]));
    expect(await listed("boss")).not.toEqual(expect.arrayContaining(["remember"]));
    expect(await listed("boss")).not.toContain("forget");
    expect(await call("boss", "remember", { text: "A fact.", about: "tests" })).toMatchObject({ isError: true });
    expect(await call("boss", "forget", { name: "a-fact" })).toMatchObject({ isError: true });
    for (const id of ["robin", "babysitter", "boss"]) expect(textOf(await call(id, "memory", { name: 3 })), id).toContain("name is text");
    // Their calls reach the tools for an agent and a Fleet alike: an empty fact is refused before any disk is asked.
    for (const id of ["robin", "babysitter"]) {
      expect(textOf(await call(id, "remember", { text: " ", about: "tests" })), id).toContain("Give the fact (text)");
      expect(textOf(await call(id, "forget", {})), id).toContain("Give the fact's name");
    }
    // A parent's hold on its own sub-agents is every role's: the Fleet's and an agent's too.
    for (const id of ["babysitter", "robin"]) {
      const names = ((await answer({ callId: 1, nodeId: id, method: "tools/list", params: {} })) as { tools: { name: string }[] }).tools.map((t) => t.name);
      expect(names, id).toEqual(expect.arrayContaining(["run_command", "answer_dialog"]));
    }
    // Reached by its English name, whatever the role, and refused on an agent that is not the caller's.
    expect(textOf(await call("robin", "run_command", { agent: "Manager", command: "/context" }))).toContain("Manager is not a sub-agent of yours");
    expect(textOf(await call("babysitter", "answer_dialog", { agent: "Robin" }))).toContain("Robin is not a sub-agent of yours");
    // Its relaunch reaches dummyPlane by its English name; an agent of the team has no such tool.
    expect(textOf(await call("boss", "relaunch", { agent: "Robin" }))).toBe("Robin is running: nothing to relaunch.");
    expect(textOf(await call("robin", "relaunch", { agent: "Robin" }))).toBe("This tool is for the fleet.");
    expect(textOf(await call("boss", "report", { summary: "x", status: "done" }))).toContain("not the Manager's");
    expect(textOf(await call("boss", "spawn_agent", { task: "x" }))).toContain("not the Manager's");
    expect(textOf(await call("boss", "propose_plan", {}))).toBe("This tool is for the fleet.");
    expect(textOf(await call("boss", "clean_up_mission", {}))).toBe("This tool is for the fleet.");
    expect(textOf(await call("robin", "move_card", { card: "c1", column: "Done" }))).toBe("This tool is for a mission's Manager.");
    expect(textOf(await call("babysitter", "need_user", { reason: "x" }))).toBe("This tool is for a mission's Manager.");
  });

  it("lists the Fleet no team tool while its Manager runs the mission, and refuses them", async () => {
    const list = (await answer({ callId: 1, nodeId: "babysitter", method: "tools/list", params: {} })) as { tools: { name: string }[] };
    expect(list.tools.map((t) => t.name)).not.toContain("write");
    expect(list.tools.map((t) => t.name)).not.toContain("finish");
    expect(textOf(await call("babysitter", "write", { agent: "Robin", text: "x" }))).toContain("Manager, the Manager, runs this mission's team");
    expect(textOf(await call("babysitter", "merge", {}))).toContain("runs this mission's team");
    expect(JSON.parse(textOf(await call("babysitter", "mission", {})))).toMatchObject({ runs: "manager", manager: "Manager", board: "bossboard" });
    // Looking is the Fleet's: the team and the queue, read-only.
    expect(JSON.parse(textOf(await call("babysitter", "team", {})))[0]).toMatchObject({ name: "Robin", subtask: "Login" });
  });

  it("takes a team agent's report to its Manager, once, and never to the Fleet", async () => {
    vi.mocked(notify).mockClear();
    expect(textOf(await call("robin", "report", { summary: "Login fait", status: "done" }))).toBe("Report passed on to Manager.");
    expect(lines("boss")).toEqual(["Robin reported (done): Login fait"]);
    expect(lines("babysitter")).toEqual([]);
  });

  it("lets the Manager record the work of an agent that finished without reporting, by merge with its name", async () => {
    // Robin reported in the test before: it has not, here.
    setMission("babysitter", { members: [member("robin", "Robin", "Login")] });
    expect(JSON.parse(textOf(await call("boss", "team", {})))[0]).toMatchObject({ name: "Robin", report: null });
    const text = textOf(await call("boss", "merge", { agent: "Robin", summary: "2 commits, tests pass" }));
    expect(text).toBe("Robin's work is recorded as done: its seat is free, its card follows.\nBranch dummyplane/auth :\nBatman : merged");
    expect(JSON.parse(textOf(await call("boss", "team", {})))[0]).toMatchObject({ name: "Robin", report: { status: "done", summary: "2 commits, tests pass" } });
    // The Fleet's own call is refused: the Manager runs the team.
    expect(textOf(await call("babysitter", "merge", { agent: "Robin" }))).toContain("runs this mission's team");
    setMission("babysitter", { members: [member("robin", "Robin", "Login")] });
  });

  it("tells the Fleet one line when the Manager is stuck, and one when the board is finished", async () => {
    vi.mocked(notify).mockClear();
    expect(textOf(await call("boss", "need_user", { reason: "A merge conflict\nin auth.ts" }))).toContain("Passed on to Chef");
    expect(lines("babysitter")).toEqual(["Manager needs the user: A merge conflict in auth.ts"]);
    vi.mocked(endMission).mockImplementationOnce((fleetId: string, summary: string) => setMission(fleetId, { summary }));
    // finish is refused while a task waits in the queue (`fleetFinishOpen.test.ts`): nothing waits for this one.
    const waiting = missionOf(nodesStore.getState().nodes.babysitter)?.queue;
    setMission("babysitter", { queue: [] });
    expect(textOf(await call("boss", "finish", { summary: "Login and docs\ndone." }))).toContain("Mission finished");
    expect(endMission).toHaveBeenCalledWith("babysitter", "Login and docs\ndone.");
    expect(lines("babysitter")).toEqual(["Manager needs the user: A merge conflict in auth.ts", "The board is finished: Login and docs done."]);
    setMission("babysitter", { summary: undefined, queue: waiting });
  });

  it("adds the Fleet's tasks as cards in the board's to-do column, and tells the Manager", async () => {
    vi.mocked(notify).mockClear();
    const added = await call("babysitter", "add_tasks", { tasks: [{ title: "Tests", brief: "Write the tests", budget_min: 15 }] });
    expect(textOf(added)).toContain("1 task added");
    const board = nodesStore.getState().nodes.bossboard.payload as { columns: { id: string; cardIds: string[] }[]; cards: Record<string, { title: string; notes: string }> };
    const todo = board.columns.find((c) => c.id === "todo")!;
    const card = todo.cardIds.find((id) => board.cards[id].title === "Tests")!;
    expect(board.cards[card].notes).toBe("Write the tests");
    expect(missionOf(nodesStore.getState().nodes.babysitter)?.queue?.find((task) => task.title === "Tests")?.card).toBe(card);
    expect(lines("boss")).toEqual(['Chef added 1 card to the board: "Tests". They wait in the queue: a new agent takes each as a seat frees up.']);
    expect(lines("babysitter")).toEqual([]);
  });

  it("reorders the queue and the to-do column for the Fleet, and the Manager hears the new order", async () => {
    vi.mocked(notify).mockClear();
    expect(textOf(await call("babysitter", "prioritize", { task: "tests", position: 1, priority: "high" }))).toBe('"Tests" is number 1 of 2 in the queue. "Tests": priority high.');
    const mission = missionOf(nodesStore.getState().nodes.babysitter)!;
    expect(mission.queue?.map((t) => t.title)).toEqual(["Tests", "Docs"]);
    const board = nodesStore.getState().nodes.bossboard.payload as { columns: { id: string; cardIds: string[] }[]; cards: Record<string, { priority: string }> };
    const todo = board.columns.find((c) => c.id === "todo")!.cardIds;
    expect(todo).toEqual([mission.queue![0].card, "c1"]);
    expect(board.cards[mission.queue![0].card!].priority).toBe("high");
    expect(lines("boss")).toEqual(['Chef reordered the queue: "Tests", "Docs".']);
    expect(await call("babysitter", "prioritize", { task: "Nope", position: 1 })).toMatchObject({ isError: true });
  });

  it("lets the Manager move a card by the column's title", async () => {
    expect(textOf(await call("boss", "move_card", { card: "c1", column: "in progress" }))).toBe('"Docs" moved to In progress.');
    expect(await call("boss", "move_card", { card: "zz", column: "Done" })).toMatchObject({ isError: true });
  });

  describe("the Fleet and its Manager message each other", () => {
    const names = async (id: string) => ((await answer({ callId: 1, nodeId: id, method: "tools/list", params: {} })) as { tools: { name: string }[] }).tools.map((t) => t.name);
    /** The canvas holds the Manager's terminal, closed (deleted, its record kept for Ctrl+Z) or not. */
    const sceneWithManager = (deleted: boolean) => {
      const elements = [{ id: "boss", isDeleted: deleted }];
      canvasStore.setState({ api: { getSceneElements: () => elements.filter((e) => !e.isDeleted), getSceneElementsIncludingDeleted: () => elements } as never });
    };
    const fromChef = (text: string) => `Message from Chef (your fleet; answer with message_fleet only if it calls for an answer, never just to acknowledge): ${text}`;
    const fromManager = (text: string) => `Message from Manager (your mission's Manager; answer with message_manager only if it calls for an answer, never just to acknowledge): ${text}`;

    // A Fleet's session is what message_fleet types into.
    beforeAll(() => nodesStore.getState().update("babysitter", { session: fleetSession("Chef", { cwd: "C:/code", shell: "default" }, "claude") }));
    beforeEach(() => vi.mocked(notify).mockClear());
    afterEach(() => {
      agentActivityStore.setState({ activities: {} });
      for (const id of ["babysitter", "boss"]) terminalStatusStore.getState().set(id, { state: "running" });
      setMission("babysitter", { state: "en_cours" });
      setFleetClosed("babysitter", false);
      canvasStore.setState({ api: { getSceneElements: () => [], getSceneElementsIncludingDeleted: () => [] } as never });
    });
    afterAll(() => nodesStore.getState().update("babysitter", { session: undefined }));

    it("lists message_manager to the Fleet whatever its mission's state, message_fleet to the Manager, and neither to the team", async () => {
      // tools/list is read once per session: a Fleet's starts long before its go-ahead makes a Manager.
      for (const state of ["redaction", "plan", "lancement", "en_cours", "terminee"] as const) {
        setMission("babysitter", { state });
        expect(await names("babysitter"), state).toContain("message_manager");
        expect(await names("babysitter"), state).not.toContain("message_fleet");
      }
      expect(await names("boss")).toContain("message_fleet");
      expect(await names("boss")).not.toContain("message_manager");
      for (const tool of ["message_manager", "message_fleet"]) expect(await names("robin")).not.toContain(tool);
      expect(textOf(await call("boss", "message_manager", { text: "x" }))).toBe("This tool is for the fleet.");
      expect(textOf(await call("robin", "message_fleet", { text: "x" }))).toBe("This tool is for a mission's Manager.");
    });

    it("types the Fleet's message into the Manager's terminal on one line, and the Manager's answer into the Fleet's", async () => {
      const sent = await call("babysitter", "message_manager", { text: "Tell Robin:\nuse the v2 API." });
      expect(sent).not.toMatchObject({ isError: true });
      expect(textOf(sent)).toBe("Sent to Manager. Its answer, if any, will be typed into your terminal: carry on, do not wait for it.");
      expect(lines("boss")).toEqual([fromChef("Tell Robin: use the v2 API.")]);
      const answered = await call("boss", "message_fleet", { text: "Robin\nhas it." });
      expect(textOf(answered)).toBe("Sent to Chef. Its answer, if any, will be typed into your terminal: carry on, do not wait for it.");
      expect(lines("babysitter")).toEqual([fromManager("Robin has it.")]);
    });

    it("holds a message while a dialog waits for the user in the terminal it goes to, and says so", async () => {
      agentActivityStore.setState({ activities: { boss: { activity: "waiting", since: 0 }, babysitter: { activity: "waiting", since: 0 } } as never });
      expect(textOf(await call("babysitter", "message_manager", { text: "x" }))).toBe("Manager is waiting for the user's answer to a dialog: your message is typed as soon as it is answered.");
      expect(textOf(await call("boss", "message_fleet", { text: "y" }))).toBe("Chef is waiting for the user's answer to a dialog: your message is typed as soon as it is answered.");
      // The line queue (`notify`) holds them itself, till the dialog is answered.
      expect(lines("boss")).toEqual([fromChef("x")]);
      expect(lines("babysitter")).toEqual([fromManager("y")]);
    });

    it("refuses an empty message either way, sending nothing", async () => {
      for (const [from, tool] of [["babysitter", "message_manager"], ["boss", "message_fleet"]]) {
        const refused = await call(from, tool, { text: " \n " });
        expect(refused).toMatchObject({ isError: true });
        expect(textOf(refused)).toBe("Nothing to send (text).");
      }
      expect(notify).not.toHaveBeenCalled();
    });

    it("brings back its stopped Manager with relaunch, and refuses what is not its to relaunch", async () => {
      sceneWithManager(false);
      expect(textOf(await call("babysitter", "relaunch", {}))).toBe("Manager is running: nothing to relaunch. Reach it with message_manager.");
      // Its team is the Manager's to relaunch.
      expect(textOf(await call("babysitter", "relaunch", { agent: "Robin" }))).toBe(
        "Your relaunch brings back your mission's Manager (Manager) only: its team is the Manager's to relaunch. Tell it with message_manager.",
      );
      terminalStatusStore.getState().set("boss", { state: "stopped" });
      vi.mocked(relaunchTerminal).mockClear();
      expect(textOf(await call("babysitter", "relaunch", { agent: "manager" }))).toBe(
        "Manager starts again on its own conversation; it hears where the team stands once it is up. Tell the user in one line that you started Manager again and why: they may have stopped it on purpose. stop_mission ends the mission.",
      );
      expect(relaunchTerminal).toHaveBeenCalledExactlyOnceWith("boss", expect.objectContaining({ role: "manager", fleet: "babysitter" }), "new");
      // Once the mission is over there is nothing to run: plan again.
      setMission("babysitter", { state: "terminee" });
      expect(textOf(await call("babysitter", "relaunch", {}))).toBe("No mission is running: nothing for Manager to run, nothing to relaunch. Plan again with the user (propose_plan) for what is left.");
    });

    it("refuses the Fleet's message, saying why, while no Manager takes it", async () => {
      const refusal = async () => {
        const result = await call("babysitter", "message_manager", { text: "x" });
        expect(result).toMatchObject({ isError: true });
        return textOf(result);
      };
      setMission("babysitter", { state: "plan" });
      expect(await refusal()).toContain("No Manager runs a mission of yours yet");
      setMission("babysitter", { state: "lancement" });
      expect(await refusal()).toBe("The mission is starting: its Manager gets its orders first. Nothing is sent; try again in a moment.");
      setMission("babysitter", { state: "terminee" });
      expect(await refusal()).toContain("The mission is finished: its Manager runs nothing any more, and nothing is sent.");
      setMission("babysitter", { state: "en_cours" });
      sceneWithManager(false);
      const stopped =
        "Manager is stopped: its terminal is not running, and nothing is sent. If the mission must go on, relaunch brings Manager back on its own conversation: tell the user in one line that you did and why, as they may have closed it on purpose; if they close it again, ask them rather than re-open it. stop_mission ends the mission.";
      // Its CLI back at its shell: a line would run there as a command.
      agentActivityStore.setState({ activities: { boss: { activity: "idle", since: 0, left: true } } as never });
      expect(await refusal()).toBe(stopped);
      agentActivityStore.setState({ activities: {} });
      terminalStatusStore.getState().set("boss", { state: "stopped" });
      expect(await refusal()).toBe(stopped);
      // Closed by the user: its record stays for Ctrl+Z, its element is deleted.
      sceneWithManager(true);
      expect(await refusal()).toBe("Manager is no longer on the canvas: the user closed it, and nobody runs the board. Nothing is sent. If the mission must go on, relaunch brings Manager back on its own conversation: tell the user in one line that you did and why, as they may have closed it on purpose; if they close it again, ask them rather than re-open it. stop_mission ends the mission.");
      expect(notify).not.toHaveBeenCalled();
    });

    it("refuses the Manager's message to a Fleet that is stopped or closed", async () => {
      terminalStatusStore.getState().set("babysitter", { state: "stopped" });
      expect(textOf(await call("boss", "message_fleet", { text: "x" }))).toBe("Chef is stopped: its terminal is not running, and nothing is sent. Carry on with the board.");
      terminalStatusStore.getState().set("babysitter", { state: "running" });
      setFleetClosed("babysitter", true);
      expect(textOf(await call("boss", "message_fleet", { text: "x" }))).toBe("Chef is no longer on the canvas: nothing is sent. Carry on with the board.");
      expect(notify).not.toHaveBeenCalled();
    });

    it("sends a Fleet that tries the team's write to its Manager", async () => {
      expect(textOf(await call("babysitter", "write", { agent: "Robin", text: "x" }))).toContain("message_manager tells it what the team should hear");
    });
  });

  it("stops the mission for the Fleet, the Manager told", async () => {
    vi.mocked(notify).mockClear();
    expect(await call("babysitter", "stop_mission", {})).toMatchObject({ isError: true });
    expect(textOf(await call("babysitter", "stop_mission", { reason: "The user changed their mind" }))).toContain("Mission stopped");
    expect(endMission).toHaveBeenCalledWith("babysitter", "Stopped by Chef: The user changed their mind");
    expect(lines("boss")).toEqual(["Chef stopped the mission: The user changed their mind"]);
    // The Fleet asked: no line tells it what it did.
    expect(lines("babysitter")).toEqual([]);
  });

  it("stops the mission the same way for the user's \"Stop the mission\": the Manager and the Fleet told", () => {
    vi.mocked(notify).mockClear();
    vi.mocked(endMission).mockClear();
    expect(stopMission("babysitter", { by: "user" })).toBe(true);
    expect(endMission).toHaveBeenCalledWith("babysitter", "Stopped by the user.");
    expect(lines("boss")).toEqual(["The user stopped the mission from the Fleet's panel."]);
    expect(lines("babysitter")).toEqual([
      "The user stopped the mission from your panel. Its summary is there; what was merged reaches the user's branch only if they want it (land asks them), then the mission is cleaned up (clean_up_mission, or the user from the panel).",
    ]);
  });

  it("stops nothing, and tells nobody, when no mission runs", () => {
    vi.mocked(notify).mockClear();
    vi.mocked(endMission).mockClear();
    setMission("babysitter", { state: "terminee" });
    try {
      expect(stopMission("babysitter", { by: "user" })).toBe(false);
      expect(stopMission("babysitter", { by: "fleet", reason: "Again" })).toBe(false);
    } finally {
      setMission("babysitter", { state: "en_cours" });
    }
    expect(endMission).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("gives a Codex Fleet and its Codex Manager the same tools, Remote Control aside (Claude's)", async () => {
    await nodesStore.getState().create("codexSitter", {
      workspaceId: "w1",
      kind: "fleet",
      payload: { name: "C", session: fleetSession("C", { cwd: "C:/p", shell: "default" }, "codex"), mission: { state: "en_cours", maxAgents: 2, manager: "codexBoss", members: [] } },
    });
    await nodesStore.getState().create("codexBoss", { workspaceId: "w1", kind: "terminal", payload: terminal("Manager", { agent: "codex", role: "manager", fleet: "codexSitter" }) });
    const names = async (id: string) => ((await answer({ callId: 1, nodeId: id, method: "tools/list", params: {} })) as { tools: { name: string }[] }).tools.map((t) => t.name);
    expect(await names("codexSitter")).toEqual(["mission", "propose_plan", "add_tasks", "queue", "prioritize", "tickets", "board", "team", "relaunch", "message_manager", "stop_mission", "land", "clean_up_mission", "clean_up_leftovers", "spawn_agent", "installed_extras", "linked_agents", "message_agent", "read_agent", "linked_boards", "add_board_card", "update_board_card", "move_board_card", "delete_board_card", "add_board_column", "update_board_column", "delete_board_column", "rename_board", "delete_board", "open_board", "show_output", "output_guide", "draw", "read_drawings", "erase_drawing", "list_nodes", "delete_node", "create_group", "update_group", "arrange_group", "ungroup", "delete_group", "close_agent", "write_project_note", "delete_project_note", "remember", "forget", "skills", "skill", "suggest", "run_command", "answer_dialog", "read_node", "notes", "memory"]);
    expect(await names("codexBoss")).toEqual(await names("boss"));
  });

  it("gives Remote Control the Manager too, by its name", async () => {
    vi.mocked(setRemoteControl).mockResolvedValue({ on: true, url: "https://claude.ai/x" } as never);
    expect(textOf(await call("babysitter", "remote_control", { on: true, agents: ["manager"] }))).toContain("Manager: on");
    expect(setRemoteControl).toHaveBeenCalledWith("boss", true);
  });
});

it("answers a failed step with its accent in French (backlog R5c)", async () => {
  expect(textOf(await call("batman", "step", { title: "Plan", state: "failed" }))).toBe("Plan: failed.");
});

describe("the English protocol", () => {
  it("still takes French values, and tells a former name what it became", async () => {
    expect(textOf(await call("batman", "step", { title: "Plan", state: "en_cours" }))).toBe("Plan: in_progress.");
    const old = await call("batman", "rendre_compte", { resume: "x", statut: "termine" });
    expect(old).toMatchObject({ isError: true });
    expect(textOf(old)).toBe("Tool renamed: use report.");
  });

  it("describes its tools and answers in English when the interface is in English", async () => {
    try {
      const list = (await answer({ callId: 1, nodeId: "batman", method: "tools/list", params: {} })) as { tools: { name: string; description: string }[] };
      expect(list.tools[0].description).toContain("Declare your task's steps");
      expect(textOf(await call("batman", "declare_steps", { steps: ["Plan"] }))).toBe("1 step declared.");
      expect(textOf(await call("batman", "voler", {}))).toBe("Unknown tool: voler");
    } finally {
    }
  });
});

describe("every call gets its reply, even under load or a failing reply", () => {
  const stepCall = (callId: number, nodeId: string): McpCall => ({ callId, nodeId, method: "tools/call", params: { name: "step", arguments: { title: "Plan", state: "done" } } });

  it("answers 8 agents calling 25 times at once, each call once", async () => {
    const replies = new Map<number, unknown>();
    const calls = Array.from({ length: 200 }, (_, i) => stepCall(i, i % 2 ? "batman" : "chef"));
    // The reply path is slow and out of order, as under a busy page.
    const reply = async (callId: number, result: unknown) => {
      await new Promise((resolve) => setTimeout(resolve, (callId * 7) % 13));
      replies.set(callId, result);
    };
    await Promise.all(calls.map((c) => handleCall(c, reply)));
    expect(replies.size).toBe(200);
    expect([...replies.values()].every((r) => (r as { content: unknown[] }).content.length > 0)).toBe(true);
  });

  it("turns an answer JSON cannot carry into a readable error", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(replyable(cyclic)).toMatchObject({ isError: true });
    expect(replyable(undefined)).toMatchObject({ isError: true });
    expect(replyable({ content: [] })).toEqual({ content: [] });
  });

  it("replies with a readable error when a tool's answer cannot be sent as JSON", async () => {
    const replies: unknown[] = [];
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const reply = async (_id: number, result: unknown) => void replies.push(result);
    await handleCall({ callId: 1, nodeId: "batman", method: "tools/call", params: { name: "step", arguments: { title: "Plan", state: "done" } } }, reply);
    expect(replies).toHaveLength(1);
    const bad = vi.fn(async (_id: number, result: unknown) => {
      if (result === cyclic) throw new Error("not serializable");
      replies.push(result);
    });
    await handleCall({ callId: 2, nodeId: "batman", method: "tools/call", params: { name: "step", arguments: cyclic } }, bad);
    expect(replies).toHaveLength(2);
    expect(replies[1]).toMatchObject({ isError: true });
  });

  it("tries a reply that failed once more, in a form that cannot fail", async () => {
    const seen: unknown[] = [];
    let first = true;
    const reply = async (_id: number, result: unknown) => {
      if (first) {
        first = false;
        throw new Error("ipc hiccup");
      }
      seen.push(result);
    };
    await handleCall(stepCall(1, "batman"), reply);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ isError: true });
  });
});

describe("quick_note", () => {
  it("is a top agent's: a sub-agent is told so, nothing written and no error; a fleet is refused", async () => {
    await nodesStore.getState().create("nightwing", {
      workspaceId: "w1",
      kind: "terminal",
      payload: { title: "", name: "Nightwing", agent: "claude", cwd: "C:/code", shell: "default", command: "", spawnedBy: "batman" },
    });
    const names = ((await answer({ callId: 1, nodeId: "nightwing", method: "tools/list", params: {} })) as { tools: { name: string }[] }).tools.map((t) => t.name);
    expect(names).not.toContain("quick_note");
    const result = (await call("nightwing", "quick_note", { text: "Fix login redirect" })) as { isError?: boolean };
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe("Only a top agent keeps a quick note: nothing written.");
    expect(textOf(await call("chef", "quick_note", { text: "Plan the work" }))).toBe("This tool is for agents.");
    nodesStore.getState().close("nightwing");
  });

  // A top agent of its own: by now Batman works for a mission, whose agents keep no quick note.
  beforeAll(async () => {
    await nodesStore.getState().create("alfred", {
      workspaceId: "w1",
      kind: "terminal",
      payload: { title: "", name: "Alfred", agent: "claude", cwd: "C:/code", shell: "default", command: "" },
    });
  });

  it("is listed to a top agent", async () => {
    const names = ((await answer({ callId: 1, nodeId: "alfred", method: "tools/list", params: {} })) as { tools: { name: string }[] }).tools.map((t) => t.name);
    expect(names).toContain("quick_note");
    // A built-in sub-agent calls as its parent: the description tells it the note is not its own.
    const spec = ((await answer({ callId: 1, nodeId: "alfred", method: "tools/list", params: {} })) as { tools: { name: string; description: string }[] }).tools.find((t) => t.name === "quick_note")!;
    expect(spec.description).toContain("at most 4 words each");
    expect(spec.description).toContain("a built-in sub-agent never calls it");
  });

  it("names a sentence of five words or more, to shorten, and refuses an empty note", async () => {
    const result = (await call("alfred", "quick_note", { text: "Fix login redirect\nRead the whole auth module first" })) as { isError?: boolean };
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('At most 4 words per sentence. Shorten "Read the whole auth module first", then call again.');
    expect(textOf(await call("alfred", "quick_note", { text: "  \n " }))).toContain("Write something in text");
  });

  it("says so when its terminal is on no loaded canvas", async () => {
    const result = (await call("alfred", "quick_note", { text: "Fix login redirect" })) as { isError?: boolean };
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("Your terminal is not on a loaded canvas: nothing written.");
  });
});
