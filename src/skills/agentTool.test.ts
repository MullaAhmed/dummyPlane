// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { SKILL_TOOLS, skillTool, skillToolSpecs } from "./agentTool";
import type { OpenedSkill, SkillList } from "./types";

vi.mock("@excalidraw/excalidraw", () => ({}));

type Result = { content: { text: string }[]; isError?: boolean };
const textOf = (result: Result | undefined) => result!.content[0].text;

let asked: { command: string; args: Record<string, unknown> }[];
let listed: SkillList;
let opened: OpenedSkill;

const skill = (name: string, source: OpenedSkill["source"], description = "") => ({ name, description, source, extraFiles: 0 });

beforeEach(() => {
  asked = [];
  listed = {
    skills: [skill("deploy", "dummyplane", "Ship it,\n carefully."), skill("shared", "agents"), skill("review", "claude", "Review a diff.")],
    skipped: 0,
  };
  opened = { ...skill("deploy", "dummyplane", "Ship it."), body: "Go.\n", text: "---\nname: deploy\n---\n\nGo.\n", version: "v1", files: ["scripts/run.sh"], path: "D:/repo/.dummyplane/skills/deploy" };
  mockIPC((command, args) => {
    asked.push({ command, args: (args ?? {}) as Record<string, unknown> });
    if (command === "skills_agent_list") return listed;
    if (command === "skills_agent_read") {
      if ((args as { name: string }).name === "missing") throw { kind: "invalidInput", message: "no skill named missing in this project" };
      return opened;
    }
    return undefined;
  });
});
afterEach(() => clearMocks());

describe("the skills tools", () => {
  it("are two, both read-only: skills lists, skill takes a name and an optional folder", () => {
    expect([...SKILL_TOOLS]).toEqual(["skills", "skill"]);
    const [list, read] = skillToolSpecs();
    expect(list.name).toBe("skills");
    expect(read.inputSchema).toMatchObject({ properties: { name: { type: "string" }, folder: { type: "string" } }, required: ["name"] });
  });

  it("list the project's skills by folder, dummyPlane's own first, each with what it is for", async () => {
    const text = textOf(await skillTool("n1", "skills", {}));
    expect(text).toContain("3 skills in this project");
    const own = text.indexOf(".dummyplane/skills (folder: dummyplane):");
    const shared = text.indexOf(".agents/skills (folder: agents):");
    const claude = text.indexOf(".claude/skills (folder: claude):");
    expect(own).toBeGreaterThan(-1);
    expect(own).toBeLessThan(shared);
    expect(shared).toBeLessThan(claude);
    expect(text).toContain("dummyplane:<name>");
    // A description is one line.
    expect(text).toContain("- deploy: Ship it, carefully.");
    expect(text).toContain("- shared\n");
    expect(asked).toEqual([{ command: "skills_agent_list", args: { nodeId: "n1" } }]);
  });

  it("say when the project has none, and what was left out", async () => {
    listed = { skills: [], skipped: 2 };
    const text = textOf(await skillTool("n1", "skills", {}));
    expect(text).toContain("no skills yet");
    expect(text).toContain("2 folders left out");
  });

  it("read one whole, its prefix dropped, with its folder and the files beside it", async () => {
    const text = textOf(await skillTool("n1", "skill", { name: "dummyplane:deploy" }));
    expect(asked[asked.length - 1]).toEqual({ command: "skills_agent_read", args: { nodeId: "n1", name: "deploy", source: null } });
    expect(text.startsWith("---\nname: deploy")).toBe(true);
    expect(text).toContain("Its folder: D:/repo/.dummyplane/skills/deploy");
    expect(text).toContain("1 file beside SKILL.md:\n- scripts/run.sh");
  });

  it("read from the folder asked for", async () => {
    await skillTool("n1", "skill", { name: "review", folder: "claude" });
    expect(asked[asked.length - 1]?.args).toEqual({ nodeId: "n1", name: "review", source: "claude" });
  });

  it("cut a long SKILL.md, and say so", async () => {
    opened = { ...opened, text: "x".repeat(120_000) };
    const text = textOf(await skillTool("n1", "skill", { name: "deploy" }));
    expect(text).toContain("[cut: only the first 100000 characters are shown]");
    expect(text.length).toBeLessThan(101_000);
  });

  it("refuse a missing name, an unknown folder and a skill that is not there", async () => {
    const noName = (await skillTool("n1", "skill", {})) as Result;
    expect(noName.isError).toBe(true);
    const badFolder = (await skillTool("n1", "skill", { name: "deploy", folder: "home" })) as Result;
    expect(badFolder.isError).toBe(true);
    expect(textOf(badFolder)).toContain('Unknown folder "home"');
    const missing = (await skillTool("n1", "skill", { name: "missing" })) as Result;
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toContain("no skill named missing");
  });

  it("leave another tool to the others", async () => {
    expect(await skillTool("n1", "notes", {})).toBeUndefined();
  });
});
