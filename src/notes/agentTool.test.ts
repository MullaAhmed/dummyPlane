// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { agentChanged, type AgentChange } from "@/agents/agentChanges";
import { refused } from "@/mcp/agentTools";
import { reachOf } from "@/mcp/reach";
import { linkedTeamAgents } from "@/mission/store";
import { nodesStore } from "@/store/nodes";
import { NOTE_WRITE_TOOLS, noteWriteTool, noteWriteTools, notesTool, notesToolSpec } from "./agentTool";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/agents/agentChanges", () => ({ agentChanged: vi.fn() }));
vi.mock("@/mcp/reach", () => ({ reachOf: vi.fn(), isRefusal: (value: object) => "content" in value }));
vi.mock("@/mission/store", () => ({ linkedTeamAgents: vi.fn(() => [{ nodeId: "batman", name: "Batman" }, { nodeId: "cyborg", name: "Cyborg" }]) }));

const textOf = (result: { content: { text: string }[] }) => result.content[0].text;
let asked: { command: string; args: unknown }[];

beforeEach(() => {
  asked = [];
  mockIPC((command, args) => {
    asked.push({ command, args });
    if (command === "notes_agent_list") return [{ name: "Auth", attached: true }, { name: "Deploy", attached: false }];
    if (command === "notes_agent_read") {
      if ((args as { name: string }).name === "bad") throw { kind: "invalidInput", message: "path refused: bad" };
      return "# Auth\nbody";
    }
    return undefined;
  });
});
afterEach(() => {
  clearMocks();
});

describe("the notes tool", () => {
  it("takes one optional argument and changes nothing", () => {
    const spec = notesToolSpec();
    expect(spec.name).toBe("notes");
    expect(spec.inputSchema).toMatchObject({ type: "object", properties: { name: { type: "string" } } });
    expect(spec.inputSchema).not.toHaveProperty("required");
  });

  it("lists the notes, those of the agent's group marked", async () => {
    const text = textOf(await notesTool("flash", false, {}));
    expect(text).toContain("Auth (attached to your group)");
    expect(text).toContain("Deploy");
    expect(text).not.toContain("Deploy (attached");
    expect(asked[0]).toMatchObject({ command: "notes_agent_list", args: { nodeIds: ["flash"] } });
  });

  it("asks for the fleet's agents too", async () => {
    await notesTool("chef", true, {});
    expect(linkedTeamAgents).toHaveBeenCalledWith("chef");
    expect(asked[0]).toMatchObject({ args: { nodeIds: ["chef", "batman", "cyborg"] } });
  });

  it("reads a note by its name", async () => {
    expect(textOf(await notesTool("flash", false, { name: "Auth" }))).toBe("# Auth\nbody");
    expect(asked[0]).toMatchObject({ command: "notes_agent_read", args: { nodeId: "flash", name: "Auth" } });
  });

  it("gives a refused path back as a readable error", async () => {
    const result = await notesTool("flash", false, { name: "bad" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("path refused");
  });

  it("refuses a name that is no text", async () => {
    const result = await notesTool("flash", false, { name: 3 });
    expect(result.isError).toBe(true);
    expect(asked).toEqual([]);
  });

  it("says when there are no notes", async () => {
    mockIPC(() => []);
    expect(textOf(await notesTool("flash", false, {}))).toContain("No notes in this project");
  });

  it("cuts a very long note, and says so", async () => {
    mockIPC(() => "x".repeat(200_000));
    const text = textOf(await notesTool("flash", false, { name: "long" }));
    expect(text.length).toBeLessThan(101_000);
    expect(text).toContain("note cut");
  });

  it("never cuts a long note inside an emoji: the answer goes to Rust as JSON, which refuses half of one", async () => {
    // 🎉 straddles the cut: its first half would be the last unit kept.
    mockIPC(() => `${"x".repeat(99_999)}🎉${"y".repeat(100)}`);
    const text = textOf(await notesTool("flash", false, { name: "long" }));
    expect(text.startsWith(`${"x".repeat(99_999)}\n`)).toBe(true);
  });

  it("describes itself in English", () => {
    expect(notesToolSpec().description).toContain("Markdown");
  });
});

/** The project's notes as a disk holds them: a version is the text itself, as a hash would tell it. */
let disk: Map<string, string>;
const versionOf = (name: string) => (disk.has(name) ? `v:${disk.get(name)}` : null);
/** Called as a tool reads a note: what another writer does between the tool's look and its write. */
let meanwhile: (() => void) | null;

const rustError = (message: string) => ({ kind: "invalidInput", message });

function fakeDisk() {
  mockIPC((command, raw) => {
    const args = raw as { name: string; text?: string; expected: string | null };
    asked.push({ command, args });
    if (/[/\\]/.test(args.name ?? "")) throw rustError(`note name refused: ${args.name}`);
    switch (command) {
      case "notes_agent_version":
        return { projectId: "p1", version: versionOf(args.name) };
      case "notes_agent_read": {
        const text = disk.get(args.name);
        if (text === undefined) throw rustError(`note not found: ${args.name}`);
        meanwhile?.();
        return text;
      }
      case "notes_agent_write":
      case "notes_write": {
        if (versionOf(args.name) !== args.expected) return { status: "conflict", disk: versionOf(args.name) };
        disk.set(args.name, args.text as string);
        return { status: "saved", version: versionOf(args.name) };
      }
      case "notes_agent_delete":
      case "notes_remove": {
        const text = disk.get(args.name);
        if (text === undefined || versionOf(args.name) !== args.expected) return { status: "conflict", disk: versionOf(args.name) };
        disk.delete(args.name);
        return { status: "removed", text };
      }
    }
    return undefined;
  });
}

const lastChange = (): AgentChange => {
  const calls = vi.mocked(agentChanged).mock.calls;
  return calls[calls.length - 1][0];
};

describe("the tools that write the project's notes", () => {
  beforeEach(() => {
    disk = new Map();
    meanwhile = null;
    vi.mocked(agentChanged).mockClear();
    vi.mocked(reachOf).mockReset();
    vi.mocked(reachOf).mockReturnValue({ workspaceId: "w1", scene: {} as never });
    nodesStore.setState({ nodes: { flash: { workspaceId: "w1", kind: "terminal", payload: { title: "", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" } } } });
    fakeDisk();
  });

  it("are two, each with a required name, and the Manager's list has none", () => {
    expect([...NOTE_WRITE_TOOLS]).toEqual(["write_project_note", "delete_project_note"]);
    const [write, remove] = noteWriteTools();
    expect(write.inputSchema).toMatchObject({ properties: { name: { type: "string" }, text: { type: "string" } }, required: ["name", "text"] });
    expect(remove.inputSchema).toMatchObject({ properties: { name: { type: "string" } }, required: ["name"] });
    expect(write.description).toContain("Undo");
    expect(remove.description).toContain("no trash");
    expect(noteWriteTool("flash", "notes", {})).toBeNull();
  });

  describe("write_project_note", () => {
    it("creates a note, tells the user once, and its Undo deletes it", async () => {
      const result = await noteWriteTool("flash", "write_project_note", { name: "api", text: "# API" })!;
      expect(result.isError).toBeUndefined();
      expect(textOf(result)).toContain('Note "api" created');
      expect(disk.get("api")).toBe("# API");
      expect(asked.map((a) => a.command)).toEqual(["notes_agent_version", "notes_agent_write"]);
      expect(asked[1].args).toMatchObject({ nodeId: "flash", name: "api", text: "# API", expected: null });
      expect(agentChanged).toHaveBeenCalledTimes(1);
      expect(lastChange()).toMatchObject({ agentId: "flash", workspaceId: "w1", text: 'Batman wrote note "api"' });
      expect(await lastChange().undo!()).toEqual({ done: true });
      expect(disk.has("api")).toBe(false);
    });

    it("replaces a note's whole text, and its Undo puts the old text back", async () => {
      disk.set("api", "old");
      const result = await noteWriteTool("flash", "write_project_note", { name: "api", text: "new" })!;
      expect(textOf(result)).toContain('Note "api" replaced');
      expect(textOf(result)).toContain("this session only");
      expect(disk.get("api")).toBe("new");
      expect(asked[2]).toMatchObject({ command: "notes_agent_write", args: { expected: "v:old" } });
      expect(await lastChange().undo!()).toEqual({ done: true });
      expect(disk.get("api")).toBe("old");
    });

    it("undoes by project, so the Undo works once the agent's own node is gone", async () => {
      disk.set("api", "old");
      await noteWriteTool("flash", "write_project_note", { name: "api", text: "new" });
      nodesStore.setState({ nodes: {} });
      asked.length = 0;
      expect(await lastChange().undo!()).toEqual({ done: true });
      expect(asked).toEqual([{ command: "notes_write", args: { projectId: "p1", name: "api", text: "old", expected: "v:new" } }]);
      await noteWriteTool("flash", "write_project_note", { name: "fresh", text: "x" });
      asked.length = 0;
      await lastChange().undo!();
      expect(asked).toEqual([{ command: "notes_remove", args: { projectId: "p1", name: "fresh", expected: "v:x" } }]);
    });

    it("keeps what changed since: an Undo never undoes a later change", async () => {
      disk.set("api", "old");
      await noteWriteTool("flash", "write_project_note", { name: "api", text: "new" });
      disk.set("api", "the user's");
      const edited = await lastChange().undo!();
      expect(edited).toMatchObject({ done: false });
      expect((edited as { why: string }).why).toBe('note "api" was changed again since, so it stays as it is');
      expect(disk.get("api")).toBe("the user's");

      await noteWriteTool("flash", "write_project_note", { name: "fresh", text: "x" });
      disk.set("fresh", "the user's");
      expect(await lastChange().undo!()).toMatchObject({ done: false });
      expect(disk.get("fresh")).toBe("the user's");

      await noteWriteTool("flash", "write_project_note", { name: "gone", text: "x" });
      disk.delete("gone");
      expect(await lastChange().undo!()).toEqual({ done: false, why: 'note "gone" is gone' });
      await noteWriteTool("flash", "write_project_note", { name: "gone", text: "y" });
      disk.delete("gone");
      expect(await lastChange().undo!()).toEqual({ done: false, why: 'note "gone" is gone' });
    });

    it("refuses to write over a note that changed on the disk meanwhile, and says nothing to the user", async () => {
      disk.set("api", "old");
      meanwhile = () => disk.set("api", "the user's");
      const result = await noteWriteTool("flash", "write_project_note", { name: "api", text: "new" })!;
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain('Note "api" changed on the disk meanwhile');
      expect(textOf(result)).toContain("nothing was written");
      expect(disk.get("api")).toBe("the user's");
      expect(agentChanged).not.toHaveBeenCalled();
      // A note that appeared since the agent saw there was none is as much a conflict.
      meanwhile = null;
      const appeared = noteWriteTool("flash", "write_project_note", { name: "new", text: "x" })!;
      disk.set("new", "someone's");
      expect((await appeared).isError).toBe(true);
      expect(disk.get("new")).toBe("someone's");
      expect(agentChanged).not.toHaveBeenCalled();
    });

    it("writes nothing and tells no one when the text is what the note holds already", async () => {
      disk.set("api", "same");
      const result = await noteWriteTool("flash", "write_project_note", { name: "api", text: "same" })!;
      expect(textOf(result)).toContain("nothing was written");
      expect(result.isError).toBeUndefined();
      expect(asked.map((a) => a.command)).toEqual(["notes_agent_version", "notes_agent_read"]);
      expect(agentChanged).not.toHaveBeenCalled();
    });

    it("can make an empty note", async () => {
      expect(textOf(await noteWriteTool("flash", "write_project_note", { name: "blank", text: "" })!)).toContain("created");
      expect(disk.get("blank")).toBe("");
    });

    it("gives Rust's refusal of a name back as a readable error, and changes nothing", async () => {
      const result = await noteWriteTool("flash", "write_project_note", { name: "a/b", text: "x" })!;
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("note name refused: a/b");
      expect(agentChanged).not.toHaveBeenCalled();
    });

    it("refuses a bad call before it asks the disk anything", async () => {
      const bad = async (args: Record<string, unknown>) => {
        const result = await noteWriteTool("flash", "write_project_note", args)!;
        expect(result.isError, JSON.stringify(args)).toBe(true);
        return textOf(result);
      };
      expect(await bad({ text: "x" })).toContain("Give the note's name");
      expect(await bad({ name: "  ", text: "x" })).toContain("Give the note's name");
      expect(await bad({ name: 3, text: "x" })).toContain("name is text");
      expect(await bad({ name: "api" })).toContain("Give the note's whole text");
      expect(await bad({ name: "api", text: null })).toContain("Give the note's whole text");
      expect(await bad({ name: "api", text: 3 })).toContain("text is text");
      expect(await bad({ name: "api.md", text: "x" })).toBe('Give the note\'s name without extension: "api", not "api.md".');
      expect(await bad({ name: "API.MD", text: "x" })).toContain('"API"');
      expect(asked).toEqual([]);
      expect(agentChanged).not.toHaveBeenCalled();
    });

    it("trims the name", async () => {
      await noteWriteTool("flash", "write_project_note", { name: "  api ", text: "x" });
      expect(disk.get("api")).toBe("x");
    });

    it("refuses a caller that is off its canvas, touching no disk", async () => {
      vi.mocked(reachOf).mockReturnValue(refused("You are no longer on the canvas: nothing to reach."));
      const result = await noteWriteTool("flash", "write_project_note", { name: "api", text: "x" })!;
      expect(result).toMatchObject({ isError: true });
      expect(textOf(result)).toContain("no longer on the canvas");
      expect(asked).toEqual([]);
    });
  });

  describe("delete_project_note", () => {
    it("deletes the note from the disk, says there is no trash, and its Undo writes it back", async () => {
      disk.set("api", "# API\r\n");
      const result = await noteWriteTool("flash", "delete_project_note", { name: "api" })!;
      expect(result.isError).toBeUndefined();
      expect(textOf(result)).toContain('Note "api" deleted from the disk');
      expect(textOf(result)).toContain("this session only");
      expect(disk.has("api")).toBe(false);
      expect(asked.map((a) => a.command)).toEqual(["notes_agent_version", "notes_agent_delete"]);
      expect(asked[1].args).toMatchObject({ nodeId: "flash", name: "api", expected: "v:# API\r\n" });
      expect(agentChanged).toHaveBeenCalledTimes(1);
      expect(lastChange()).toMatchObject({ agentId: "flash", workspaceId: "w1", text: 'Batman deleted note "api" from disk (its Undo lasts for this session)' });
      expect(await lastChange().undo!()).toEqual({ done: true });
      expect(disk.get("api")).toBe("# API\r\n");
    });

    it("undoes by project, writing back only where no note of that name exists", async () => {
      disk.set("api", "old");
      await noteWriteTool("flash", "delete_project_note", { name: "api" });
      disk.set("api", "a new one");
      asked.length = 0;
      const undone = await lastChange().undo!();
      expect(undone).toEqual({ done: false, why: 'a note named "api" exists again since, so it stays as it is' });
      expect(disk.get("api")).toBe("a new one");
      expect(asked).toEqual([{ command: "notes_write", args: { projectId: "p1", name: "api", text: "old", expected: null } }]);
    });

    it("refuses an unknown note", async () => {
      const result = await noteWriteTool("flash", "delete_project_note", { name: "nope" })!;
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain('No note named "nope"');
      expect(asked.map((a) => a.command)).toEqual(["notes_agent_version"]);
      expect(agentChanged).not.toHaveBeenCalled();
    });

    it("keeps a note that changed on the disk meanwhile, or went", async () => {
      disk.set("api", "old");
      const pending = noteWriteTool("flash", "delete_project_note", { name: "api" })!;
      disk.set("api", "the user's");
      const result = await pending;
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("nothing was deleted");
      expect(disk.get("api")).toBe("the user's");
      expect(agentChanged).not.toHaveBeenCalled();
    });

    it("gives Rust's refusal (a link, a note that cannot be read) back as a readable error", async () => {
      mockIPC((command) => {
        if (command === "notes_agent_version") return { projectId: "p1", version: "v" };
        throw rustError("path refused: link");
      });
      const result = await noteWriteTool("flash", "delete_project_note", { name: "link" })!;
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("path refused: link");
      expect(agentChanged).not.toHaveBeenCalled();
    });

    it("refuses a bad call, and a caller off its canvas, before it asks the disk anything", async () => {
      for (const args of [{}, { name: 3 }, { name: "api.md" }]) {
        expect(await noteWriteTool("flash", "delete_project_note", args)).toMatchObject({ isError: true });
      }
      vi.mocked(reachOf).mockReturnValue(refused("Your workspace's canvas is not loaded."));
      expect(await noteWriteTool("flash", "delete_project_note", { name: "api" })).toMatchObject({ isError: true });
      expect(asked).toEqual([]);
    });
  });
});
