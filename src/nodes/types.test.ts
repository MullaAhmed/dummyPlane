import { describe, expect, it } from "vitest";
import { MAX_STORED_TASK, readFilePayload, readFleetPayload, readOutputPayload, readTerminalPayload } from "./types";

describe("the one session id (AN-3b): a node saved with each CLI's own field reads into it", () => {
  const stored = { title: "t", name: "Batman", cwd: "C:/api", shell: "default", command: "" };

  it("takes Claude's conversation and Codex's thread from the fields they were kept in", () => {
    expect(readTerminalPayload({ ...stored, agent: "claude", claudeSessionId: "c1" })?.sessionId).toBe("c1");
    expect(readTerminalPayload({ ...stored, agent: "codex", codexSessionId: "x1" })?.sessionId).toBe("x1");
    const read = readTerminalPayload({ ...stored, agent: "claude", claudeSessionId: "c1" });
    expect(read).not.toHaveProperty("claudeSessionId");
    expect(read).not.toHaveProperty("codexSessionId");
  });

  it("reads each id for its own CLI only: a Claude id left on a terminal switched to Codex is not Codex's thread", () => {
    const left = { ...stored, claudeSessionId: "c1", codexSessionId: "x1" };
    expect(readTerminalPayload({ ...left, agent: "codex" })?.sessionId).toBe("x1");
    expect(readTerminalPayload({ ...left, agent: "claude" })?.sessionId).toBe("c1");
    for (const agent of ["gemini", "grok", "aider", "shell"]) expect(readTerminalPayload({ ...left, agent }), agent).not.toHaveProperty("sessionId");
  });

  it("keeps the new field when it is there, whatever else the node holds", () => {
    expect(readTerminalPayload({ ...stored, agent: "gemini", sessionId: "g1", claudeSessionId: "c1" })?.sessionId).toBe("g1");
    expect(readTerminalPayload({ ...stored, agent: "claude", sessionId: "n1", claudeSessionId: "c1" })?.sessionId).toBe("n1");
    expect(readTerminalPayload({ ...stored, agent: "claude", sessionId: "" })).not.toHaveProperty("sessionId");
  });

  it("reads the output style a terminal names, and the one its process started with", () => {
    const launched = { cwd: "C:/api", shell: "default", command: "", model: "", effort: "", permission: "", accountId: "" };
    const read = readTerminalPayload({ ...stored, agent: "claude", outputStyle: " Pirate Talk ", launched: { ...launched, outputStyle: "Concise" } });
    expect(read?.outputStyle).toBe("Pirate Talk");
    expect(read?.launched?.outputStyle).toBe("Concise");
    // None, or not a name: none read, and a start noted before output styles still reads whole.
    const plain = readTerminalPayload({ ...stored, agent: "claude", outputStyle: "  ", launched });
    expect(plain).not.toHaveProperty("outputStyle");
    expect(plain?.launched).toEqual(launched);
    expect(readTerminalPayload({ ...stored, agent: "claude", outputStyle: 4 })).not.toHaveProperty("outputStyle");
  });

  it("reads the conversation kept aside in the launched settings from either name", () => {
    const launched = { cwd: "C:/api", shell: "default", command: "", model: "", effort: "", permission: "", accountId: "" };
    expect(readTerminalPayload({ ...stored, agent: "claude", launched: { ...launched, claudeSessionId: "old" } })?.launched?.sessionId).toBe("old");
    expect(readTerminalPayload({ ...stored, agent: "gemini", launched: { ...launched, sessionId: "g-old" } })?.launched?.sessionId).toBe("g-old");
  });
});

describe("readTerminalPayload", () => {
  it("reads a payload saved before agents and names existed", () => {
    expect(readTerminalPayload({ title: "Claude Code · api", cwd: "C:/api", preset: "claude", command: "", shell: "cmd", sessionId: "s1" })).toEqual({
      title: "Claude Code · api",
      name: "",
      agent: "claude",
      cwd: "C:/api",
      shell: "cmd",
      command: "",
      sessionId: "s1",
    });
  });

  it("keeps a current payload as it is", () => {
    const payload = {
      title: "Ollama · api",
      name: "Batman",
      agent: "ollama",
      cwd: "C:/api",
      shell: "powershell",
      command: "",
      ollama: { model: "llama3", mode: "code" },
    };
    expect(readTerminalPayload(payload)).toEqual(payload);
  });

  it("keeps the model router's switch when it is set, on or off, so it survives a reload; unset, it follows", () => {
    const batman = { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" };
    expect(readTerminalPayload({ ...batman, router: true })?.router).toBe(true);
    // Off is a veto the user set for it and its tree: it is kept, not read as unset.
    expect(readTerminalPayload({ ...batman, router: false })?.router).toBe(false);
    expect(readTerminalPayload({ ...batman, router: "on" })).toEqual(batman);
    expect(readTerminalPayload(batman)?.router).toBeUndefined();
    // Through the saved form too: what the canvas stores is what it reads back.
    expect(readTerminalPayload(JSON.parse(JSON.stringify({ ...batman, model: "claude-haiku-5-5", router: true })))).toEqual({ ...batman, model: "claude-haiku-5-5", router: true });
    expect(readTerminalPayload(JSON.parse(JSON.stringify({ ...batman, router: false })))).toEqual({ ...batman, router: false });
  });

  it("keeps an agent's message bar open only when it was opened", () => {
    const batman = { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" };
    expect(readTerminalPayload({ ...batman, inputOpen: true })?.inputOpen).toBe(true);
    expect(readTerminalPayload({ ...batman, inputOpen: false })).toEqual(batman);
    expect(readTerminalPayload({ ...batman, inputOpen: "yes" })).toEqual(batman);
  });

  it("keeps the step of its parent's frieze a sub-agent carries across a restart, and no empty one", () => {
    const robin = { title: "Tests", name: "Robin", agent: "claude", cwd: "C:/code", shell: "default", command: "", spawnedBy: "batman", forStep: "Runs & connections" };
    expect(readTerminalPayload(robin)).toEqual(robin);
    expect(readTerminalPayload({ ...robin, forStep: "" })?.forStep).toBeUndefined();
    expect(readTerminalPayload({ ...robin, forStep: 3 })?.forStep).toBeUndefined();
  });

  it("keeps the cards an agent carries across a restart, one stored before it could carry several included", () => {
    const robin = { title: "Tests", name: "Robin", agent: "claude", cwd: "C:/code", shell: "default", command: "", forCards: [{ board: "b1", card: "c1", settled: true }, { board: "b1", card: "c2" }] };
    expect(readTerminalPayload(robin)).toEqual(robin);
    const { forCards: _cards, ...bare } = robin;
    expect(readTerminalPayload({ ...bare, forCard: { board: "b1", card: "c1" } })).toEqual({ ...bare, forCards: [{ board: "b1", card: "c1" }] });
    expect(readTerminalPayload({ ...bare, forCards: [{ board: "b1" }, null, { board: "", card: "c1" }] })).toEqual(bare);
  });

  it("keeps a sub-agent's task across a restart, its start only, and no empty one", () => {
    const robin = { title: "Tests", name: "Robin", agent: "claude", cwd: "C:/code", shell: "default", command: "", spawnedBy: "batman", task: "Write the tests" };
    expect(readTerminalPayload(robin)).toEqual(robin);
    expect(readTerminalPayload({ ...robin, task: "x".repeat(MAX_STORED_TASK + 50) })?.task).toHaveLength(MAX_STORED_TASK);
    // Never inside an emoji: read_node says the task through Rust, which refuses half of one.
    expect(readTerminalPayload({ ...robin, task: `${"x".repeat(MAX_STORED_TASK - 1)}🎉 more` })?.task).toBe("x".repeat(MAX_STORED_TASK - 1));
    expect(readTerminalPayload({ ...robin, task: "  " })?.task).toBeUndefined();
    expect(readTerminalPayload({ ...robin, task: 42 })?.task).toBeUndefined();
  });

  it("keeps across a restart that a sub-agent's title names a task it finished", () => {
    const robin = { title: "Tests", name: "Robin", agent: "claude", cwd: "C:/code", shell: "default", command: "", spawnedBy: "batman", task: "Fix the bug" };
    expect(readTerminalPayload({ ...robin, staleTitle: true })).toEqual({ ...robin, staleTitle: true });
    expect(readTerminalPayload({ ...robin, staleTitle: "yes" })).toEqual(robin);
  });

  it("keeps across a restart that a sub-agent is a manager its spawner opened, and no mission's Manager", () => {
    const robin = { title: "Release", name: "Robin", agent: "claude", cwd: "C:/code", shell: "default", command: "", spawnedBy: "batman", task: "Run the release" };
    const read = readTerminalPayload({ ...robin, coordinator: true });
    expect(read).toEqual({ ...robin, coordinator: true });
    expect(read?.role).toBeUndefined();
    expect(readTerminalPayload({ ...robin, coordinator: "yes" })).toEqual(robin);
    // Switched off by hand or undone: words never turn it on again, after a restart too.
    expect(readTerminalPayload({ ...robin, coordinatorOff: true })).toEqual({ ...robin, coordinatorOff: true });
  });

  it("keeps across a restart that dummyPlane stopped a finished sub-agent to free its memory", () => {
    const robin = { title: "Tests", name: "Robin", agent: "claude", cwd: "C:/code", shell: "default", command: "", spawnedBy: "batman", sessionId: "s1" };
    expect(readTerminalPayload({ ...robin, stoppedFinished: true })).toEqual({ ...robin, stoppedFinished: true });
    expect(readTerminalPayload({ ...robin, stoppedFinished: "yes" })).toEqual(robin);
  });

  it("keeps across a restart that the agent of a terminal was started by hand in its shell, for an agent only", () => {
    const batman = { title: "Claude · api", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "", sessionId: "s1" };
    expect(readTerminalPayload({ ...batman, fromShell: true })).toEqual({ ...batman, fromShell: true });
    expect(readTerminalPayload({ ...batman, fromShell: "yes" })).toEqual(batman);
    // A shell has no agent to have started in it.
    expect(readTerminalPayload({ ...batman, agent: "shell", fromShell: true })?.fromShell).toBeUndefined();
  });

  it("reads where its agent works, whole or not at all", () => {
    const batman = { title: "Claude · api", name: "Batman", agent: "claude", cwd: "C:/api", shell: "default", command: "" };
    const worksIn = { folder: "C:/api.worktrees/auth", sessionId: "s1" };
    expect(readTerminalPayload({ ...batman, worksIn })?.worksIn).toEqual(worksIn);
    expect(readTerminalPayload({ ...batman, worksIn: { folder: "C:/api", sessionId: 4 } })?.worksIn).toEqual({ folder: "C:/api" });
    for (const broken of [null, "C:/api", {}, { folder: "" }, { sessionId: "s1" }]) expect(readTerminalPayload({ ...batman, worksIn: broken })).not.toHaveProperty("worksIn");
  });

  it("rejects what cannot be launched", () => {
    expect(readTerminalPayload(null)).toBeNull();
    expect(readTerminalPayload({ agent: "vim", cwd: "C:/" })).toBeNull();
    expect(readTerminalPayload({ agent: "shell" })).toBeNull();
    expect(readTerminalPayload({ agent: "shell", cwd: "C:/", shell: "zsh" })?.shell).toBe("default");
  });
});

describe("readFleetPayload", () => {
  it("keeps the given name and names the others Fleet", () => {
    expect(readFleetPayload({ name: "Chef" })).toEqual({ name: "Chef" });
    expect(readFleetPayload({ name: "  " })).toEqual({ name: "Fleet" });
    expect(readFleetPayload({})).toEqual({ name: "Fleet" });
    expect(readFleetPayload(null)).toEqual({ name: "Fleet" });
  });

  it("reads the former default names as Fleet, its session's too, and keeps a chosen one", () => {
    const session = { agent: "claude", cwd: "D:/p", name: "Orchestrator", title: "Orchestrator" };
    const read = readFleetPayload({ name: "Orchestrator", session });
    expect(read.name).toBe("Fleet");
    expect(read.session).toMatchObject({ name: "Fleet", title: "Fleet", role: "orchestrator" });
    expect(readFleetPayload({ name: "Orchestrateur" }).name).toBe("Fleet");
    expect(readFleetPayload({ name: "Orchestrator of Atlas" }).name).toBe("Orchestrator of Atlas");
  });

  it("keeps its message field open only when it was opened", () => {
    expect(readFleetPayload({ name: "Chef", inputOpen: true })).toEqual({ name: "Chef", inputOpen: true });
    expect(readFleetPayload({ name: "Chef", inputOpen: false })).toEqual({ name: "Chef" });
    expect(readFleetPayload({ name: "Chef", inputOpen: "yes" })).toEqual({ name: "Chef" });
  });

  it("keeps its fleet type, and has none (Generic) when there is none or it is not an id", () => {
    expect(readFleetPayload({ name: "Chef", fleetTypeId: " t1 " })).toEqual({ name: "Chef", fleetTypeId: "t1" });
    for (const fleetTypeId of [undefined, "", "  ", 4, null, {}]) expect(readFleetPayload({ name: "Chef", fleetTypeId }), String(fleetTypeId)).toEqual({ name: "Chef" });
  });
});

describe("a fleet's session", () => {
  const session = { title: "Chef", name: "Chef", agent: "claude", cwd: "C:/code", shell: "default", command: "", sessionId: "s1", role: "orchestrator" };

  it("reads it back as the fleet's Claude session", () => {
    expect(readFleetPayload({ name: "Chef", session })).toEqual({ name: "Chef", session });
    expect(readTerminalPayload(session)?.role).toBe("orchestrator"); // The stored role, see STORED_FLEET_ROLE.
  });

  it("keeps the model the router chose", () => {
    expect(readTerminalPayload({ ...session, model: "claude-haiku-5-5" })?.model).toBe("claude-haiku-5-5");
    expect(readTerminalPayload({ ...session, model: 4 })?.model).toBeUndefined();
  });

  it("keeps an effort level Claude Code knows, and drops any other", () => {
    expect(readTerminalPayload({ ...session, effort: "xhigh" })?.effort).toBe("xhigh");
    expect(readTerminalPayload({ ...session, effort: "ultra; rm -rf /" })?.effort).toBeUndefined();
    expect(readTerminalPayload({ ...session, effort: 3 })?.effort).toBeUndefined();
  });

  it("still reads the stored title a saved canvas holds, though the edit panel no longer edits it", () => {
    expect(readTerminalPayload({ ...session, title: "Review of api" })?.title).toBe("Review of api");
  });

  it("keeps Remote Control on", () => {
    expect(readTerminalPayload({ ...session, remoteControl: true })?.remoteControl).toBe(true);
    expect(readTerminalPayload({ ...session, remoteControl: "oui" })?.remoteControl).toBeUndefined();
  });

  it("drops a session that is not Claude's or cannot launch", () => {
    expect(readFleetPayload({ name: "Chef", session: { ...session, agent: "shell" } })).toEqual({ name: "Chef" });
    expect(readFleetPayload({ name: "Chef", session: 3 })).toEqual({ name: "Chef" });
  });
});

it("keeps a fleet's night through a restart: it still waits for nobody, and still reads Linear", () => {
  const session = { title: "Fleet", name: "Fleet", agent: "claude", cwd: "C:/p", shell: "default", command: "", role: "orchestrator", permission: "edits", linear: true };
  expect(readFleetPayload({ name: "Fleet", session }).session).toMatchObject({ permission: "edits", linear: true });
  expect(readFleetPayload({ name: "Fleet", session: { ...session, linear: "yes" } }).session).not.toHaveProperty("linear");
});

it("reads a fleet's mission with it", () => {
  const mission = { state: "plan", maxAgents: 4, name: "Auth", members: [] };
  expect(readFleetPayload({ name: "Chef", mission })).toEqual({ name: "Chef", mission });
  expect(readFleetPayload({ name: "Chef", mission: { state: "?" } })).toEqual({ name: "Chef" });
});

describe("readFilePayload", () => {
  it("keeps a usable path", () => {
    expect(readFilePayload({ path: "docs/a.md", extra: 1 })).toEqual({ path: "docs/a.md" });
  });

  it("refuses a missing, blank or non-text path", () => {
    expect(readFilePayload(null)).toBeNull();
    expect(readFilePayload({})).toBeNull();
    expect(readFilePayload({ path: "  " })).toBeNull();
    expect(readFilePayload({ path: 3 })).toBeNull();
  });
});

describe("a minimized terminal (./terminal/minimize.ts)", () => {
  const terminal = { title: "T", name: "Batman", agent: "claude", cwd: "C:/api", shell: "default", command: "" };

  it("reads back that it is minimized, the height it expands to and its agent's last report", () => {
    const saved = { ...terminal, minimized: true, expandedHeight: 520, lastReport: { status: "done", summary: "All good" } };
    expect(readTerminalPayload(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    for (const status of ["blocked", "failed"]) {
      expect(readTerminalPayload({ ...terminal, lastReport: { status, summary: "Needs a key" } })?.lastReport).toEqual({ status, summary: "Needs a key" });
    }
  });

  it("drops what it cannot use", () => {
    for (const minimized of [false, "yes", 1]) expect(readTerminalPayload({ ...terminal, minimized })).not.toHaveProperty("minimized");
    for (const expandedHeight of [0, -1, Number.NaN, Infinity, "500", null]) {
      expect(readTerminalPayload({ ...terminal, expandedHeight })).not.toHaveProperty("expandedHeight");
    }
    const reports = [null, "done", { status: "termine", summary: "x" }, { status: "done" }, { status: "done", summary: 3 }, { summary: "x" }];
    for (const lastReport of reports) expect(readTerminalPayload({ ...terminal, lastReport })).not.toHaveProperty("lastReport");
    expect(readTerminalPayload({ ...terminal, minimized: "yes", expandedHeight: -1, lastReport: "done" })).toEqual(terminal);
  });
});

describe("readOutputPayload", () => {
  it("reads what an agent showed, and fills what a payload lacks", () => {
    const ui = 'root = Stack([Text("x")])';
    expect(readOutputPayload({ title: "Tests", source: "t1", ui, updatedAt: 3 })).toEqual({ title: "Tests", source: "t1", ui, updatedAt: 3 });
    expect(readOutputPayload({ ui })).toEqual({ title: "", source: "", ui, updatedAt: 0 });
    expect(readOutputPayload({ title: "x", source: 3, ui, updatedAt: Number.NaN })).toEqual({ title: "x", source: "", ui, updatedAt: 0 });
  });

  it("refuses a payload without content", () => {
    for (const raw of [null, "x", {}, { title: "T", ui: 3 }]) expect(readOutputPayload(raw)).toBeNull();
  });
});

describe("a report written in OpenUI Lang", () => {
  it("keeps its program beside its text, and drops a program that is not a string", () => {
    const base = { title: "T", name: "N", agent: "claude", cwd: "C:/", shell: "default", command: "" };
    const ui = 'root = Stack([Text("ok")])';
    expect(readTerminalPayload({ ...base, lastReport: { status: "done", summary: "ok", ui } })?.lastReport).toEqual({ status: "done", summary: "ok", ui });
    expect(readTerminalPayload({ ...base, lastReport: { status: "done", summary: "ok", ui: 4 } })?.lastReport).toEqual({ status: "done", summary: "ok" });
  });
});
describe("the folders a terminal is granted (--add-dir)", () => {
  const base = { title: "T", name: "N", agent: "claude", cwd: "C:/", shell: "default", command: "" };

  it("keeps them, trimmed, and drops what is not a folder: non-strings and blanks", () => {
    expect(readTerminalPayload({ ...base, addDirs: ["C:/Temp/x/auth", "  D:/other  ", "", "   ", 3, null, { dir: "x" }] })?.addDirs).toEqual(["C:/Temp/x/auth", "D:/other"]);
  });

  it("keeps none when there is none to keep: a list of nothing, or not a list", () => {
    for (const addDirs of [[], ["", "  "], [1, 2], "C:/Temp/x", null, { 0: "C:/x" }, undefined]) {
      expect(readTerminalPayload({ ...base, addDirs })).not.toHaveProperty("addDirs");
    }
  });

  it("round-trips through what is saved", () => {
    const saved = readTerminalPayload(JSON.parse(JSON.stringify({ ...base, addDirs: ["C:/Temp/x/auth"] })));
    expect(saved?.addDirs).toEqual(["C:/Temp/x/auth"]);
    expect(readTerminalPayload(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  });
});

describe("a chat run by the engine", () => {
  const stored = { title: "t", name: "Batman", agent: "claude", cwd: "C:/api", shell: "default", command: "" };

  it("keeps a valid engine block, and drops one without its thread or its model", () => {
    expect(readTerminalPayload({ ...stored, engine: { threadId: "t1", model: "m1" } })?.engine).toEqual({ threadId: "t1", model: "m1" });
    expect(readTerminalPayload({ ...stored, engine: { threadId: "t1", model: "m1", launched: true } })?.engine).toEqual({ threadId: "t1", model: "m1", launched: true });
    expect(readTerminalPayload({ ...stored, engine: { model: "m1" } })).not.toHaveProperty("engine");
    expect(readTerminalPayload({ ...stored, engine: { threadId: "t1" } })).not.toHaveProperty("engine");
    expect(readTerminalPayload({ ...stored, engine: { threadId: "", model: "m1" } })).not.toHaveProperty("engine");
    expect(readTerminalPayload({ ...stored, engine: "t1" })).not.toHaveProperty("engine");
  });
});

describe("a chat in terminal view", () => {
  const stored = { title: "t", name: "Batman", agent: "claude", cwd: "C:/api", shell: "default", command: "" };
  const aside = { threadId: "t1", model: "m1", mode: "auto", sessionId: "s1", launched: true };

  it("keeps the chat's session id once the engine named it", () => {
    expect(readTerminalPayload({ ...stored, engine: { threadId: "t1", model: "m1", sessionId: "s1" } })?.engine?.sessionId).toBe("s1");
    expect(readTerminalPayload({ ...stored, engine: { threadId: "t1", model: "m1", sessionId: "" } })?.engine).not.toHaveProperty("sessionId");
  });

  it("keeps its chat aside, and is always under a chat, whatever was stored", () => {
    const payload = readTerminalPayload({ ...stored, sessionId: "s1", permission: "edits", chatAside: aside });
    expect(payload?.chatAside).toEqual(aside);
    expect(payload?.engine).toBeUndefined();
    expect(payload?.underChat).toBe(true);
  });

  it("is never a chat and a terminal at once: a chat drops what was aside", () => {
    const payload = readTerminalPayload({ ...stored, engine: { threadId: "t2", model: "m2" }, chatAside: aside });
    expect(payload?.engine?.threadId).toBe("t2");
    expect(payload).not.toHaveProperty("chatAside");
  });

  it("is a Claude agent's only, and drops a block it could not run", () => {
    expect(readTerminalPayload({ ...stored, agent: "codex", chatAside: aside })).not.toHaveProperty("chatAside");
    expect(readTerminalPayload({ ...stored, chatAside: { threadId: "t1" } })).not.toHaveProperty("chatAside");
  });

  it("round-trips through what is saved", () => {
    const saved = readTerminalPayload(JSON.parse(JSON.stringify({ ...stored, sessionId: "s1", permission: "edits", underChat: true, chatAside: aside })));
    expect(readTerminalPayload(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  });
});
