import { describe, expect, it } from "vitest";
import { commandAt, isSlashCommand, matchCommands, offeredFor, spelledFor, takesCommands } from "./slashCommands";

describe("isSlashCommand", () => {
  it("knows a command for the agents' CLI by its leading slash", () => {
    expect(isSlashCommand("/effort ultracode")).toBe(true);
    expect(isSlashCommand("  /remote-control")).toBe(true);
    expect(isSlashCommand("lance les tests /vite")).toBe(false);
    expect(isSlashCommand("/")).toBe(false);
    // A path stays a shell command.
    expect(isSlashCommand("/usr/bin/make test")).toBe(false);
    expect(isSlashCommand("/c/Users/x/run.sh")).toBe(false);
  });
});

describe("commandAt", () => {
  it("finds the /word typed at the start of the command, after its mentions", () => {
    expect(commandAt("/ef", 3)).toEqual({ start: 0, query: "ef" });
    expect(commandAt("@thor/hulk /rem", 15)).toEqual({ start: 11, query: "rem" });
    expect(commandAt("/", 1)).toEqual({ start: 0, query: "" });
  });

  it("is null past the command's name or inside a sentence", () => {
    expect(commandAt("/effort ", 8)).toBeNull();
    expect(commandAt("lance /ef", 9)).toBeNull();
    expect(commandAt("C:/code", 7)).toBeNull();
  });
});

describe("matchCommands", () => {
  it("lists the commands starting with the query, then those containing it", () => {
    expect(matchCommands("ef").map((c) => c.name)).toEqual(["/effort"]);
    expect(matchCommands("remote").map((c) => c.name)).toEqual(["/remote-control"]);
    expect(matchCommands("").length).toBeGreaterThan(5);
    expect(matchCommands("zz")).toEqual([]);
  });
});

describe("takesCommands", () => {
  it("leaves out the terminals without an agent: a shell would run /effort as a program", () => {
    expect(takesCommands("claude")).toBe(true);
    expect(takesCommands("codex")).toBe(true);
    expect(takesCommands("shell")).toBe(false);
    expect(takesCommands("custom")).toBe(false);
  });
});

describe("spelledFor", () => {
  it("spells a command of the list as each CLI does, the words after it kept", () => {
    expect(spelledFor("claude", "/compact keep the plan")).toBe("/compact keep the plan");
    expect(spelledFor("gemini", "/compact keep the plan")).toBe("/compress keep the plan");
    expect(spelledFor("gemini", "/usage")).toBe("/stats model");
    expect(spelledFor("opencode", "/clear")).toBe("/new");
    expect(spelledFor("grok", "/status")).toBe("/status");
    expect(spelledFor("aider", "/effort high")).toBe("/reasoning-effort high");
    // A command the list has no word for goes as typed.
    expect(spelledFor("gemini", "/mcp list")).toBe("/mcp list");
    expect(spelledFor("codex", "run the tests")).toBe("run the tests");
  });

  it("is null for a command that CLI has no word for", () => {
    expect(spelledFor("gemini", "/effort high")).toBeNull();
    expect(spelledFor("codex", "/effort high")).toBeNull();
    expect(spelledFor("gemini", "/fast")).toBeNull();
    for (const agent of ["codex", "gemini", "grok", "qwen", "cursor", "opencode", "aider", "ollama"] as const) expect(spelledFor(agent, "/remote-control"), agent).toBeNull();
  });
});

describe("offeredFor", () => {
  const names = (agents: Parameters<typeof offeredFor>[0]) => offeredFor(agents).map((c) => c.name);

  it("offers every command while nobody is addressed", () => {
    expect(names([])).toEqual(["/effort", "/model", "/remote-control", "/compact", "/clear", "/context", "/usage", "/fast", "/status"]);
  });

  it("offers first what every CLI addressed takes, then, marked, what only some do, and no command none takes", () => {
    const list = offeredFor(["claude", "codex", "gemini", "grok"]);
    expect(list.map((c) => c.name)).toEqual(["/model", "/compact", "/clear", "/usage", "/status", "/effort", "/remote-control", "/context", "/fast"]);
    const byName = Object.fromEntries(list.map((c) => [c.name, c]));
    expect(byName["/compact"].takers).toEqual(["claude", "codex", "gemini", "grok"]);
    expect(byName["/effort"]).toMatchObject({ takers: ["claude", "grok"], of: 4 });
    expect(byName["/remote-control"]).toMatchObject({ takers: ["claude"], of: 4 });
    expect(names(["gemini", "codex"])).not.toContain("/effort");
    expect(names(["gemini"])).not.toContain("/context");
  });

  it("counts a CLI once, however many terminals it has", () => {
    expect(offeredFor(["claude", "claude", "gemini"]).find((c) => c.name === "/effort")).toMatchObject({ takers: ["claude"], of: 2 });
  });

  it("is what matchCommands filters", () => {
    expect(matchCommands("rem", offeredFor(["claude", "gemini"])).map((c) => c.name)).toEqual(["/remote-control"]);
    expect(matchCommands("eff", offeredFor(["gemini"]))).toEqual([]);
  });
});
