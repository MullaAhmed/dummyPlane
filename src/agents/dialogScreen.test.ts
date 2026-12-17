import { describe, expect, it } from "vitest";
import { dialogOf } from "./dialogScreen";
import { MCP_ONE, MCP_MANY, MCP_AUTH_NOTICE, PERMISSION, TRUST, LOGIN, CLAUDE, WORKING, QUOTED, CODEX_TRUST, CODEX, GEMINI_PERMISSION, GEMINI_TRUST, GEMINI_AUTH, GEMINI_LIST, GROK_PERMISSION, GROK_TRUST, QUESTION_TABS } from "./dialogFixtures";
import { readDialog } from "./parentControl";

describe("a question of several parts, in tabs (captured 2026-12-17)", () => {
  it("reads each part as a question with its options, and the next part as another dialog", () => {
    // Before, the framed question's lines and every description were read as choices, the cursor on the fourth.
    const first = dialogOf(QUESTION_TABS);
    expect(first).toMatchObject({ kind: "question", selected: 0 });
    expect(first?.options).toEqual(["1. Role lanes + hand-off (Recommended)", "2. Peer-to-peer, no Manager", "3. Same engine, new picture", "4. Type something else"]);
    // Its whole question, its bar left out, cut from its start when long: what it asks is at its end.
    expect(first?.question).toContain("For the 'workflow' Fleet you described");
    expect(first?.question).toMatch(/described, which model\?$/);
    const second = QUESTION_TABS.replace("described, which model?", "described, who suggests?").replace("1. Role lanes + hand-off (Recommended)", "1. Both, aided by memory").replace("Ask  Fleet model   Who", "Ask  Fleet model ✔ Who");
    expect(dialogOf(second)?.kind).toBe("question");
    expect(readDialog(second, "claude")?.id).not.toBe(readDialog(QUESTION_TABS, "claude")?.id);
  });
});

describe("dialogOf", () => {
  it("reads Claude Code's question about a project's new MCP server, its choices and the one selected", () => {
    expect(dialogOf(MCP_ONE)).toEqual({
      kind: "mcp",
      title: "New MCP server found in this project: supabase",
      detail: "MCP servers may execute code or access system resources. All tool calls",
      options: ["Use this MCP server", "Use this and all future MCP servers in this project", "Continue without using this MCP server"],
      selected: 2,
    });
    expect(dialogOf(MCP_MANY)).toMatchObject({ kind: "mcp", title: "8 new MCP servers found in this project", options: ["Enable selected"] });
  });

  it("reads a permission request: its tool, what it is for, its question, and when Claude Code refuses it by itself", () => {
    expect(dialogOf(PERMISSION)).toEqual({
      kind: "permission",
      title: "Bash command",
      detail: "Stop background run and delete stray T11 artifacts in worktree",
      question: "Do you want to proceed?",
      options: ["1. Yes", "2. No"],
      selected: 0,
      blocksInMs: 110_000,
    });
  });

  it("reads a trust question and the login screen, which names no keys", () => {
    expect(dialogOf(TRUST)).toMatchObject({
      kind: "trust",
      question: "Quick safety check: Is this a project you created or one you trust?",
      options: ["No, exit", "Yes, I trust this folder"],
      selected: 0,
    });
    expect(dialogOf(LOGIN)).toMatchObject({ kind: "login", title: "Select login method:", selected: 0 });
    expect(dialogOf(CODEX_TRUST, "codex")).toMatchObject({ kind: "trust", options: ["1. Trust and continue", "2. Back to Agent Command Center"], selected: 0 });
  });

  it("sees no dialog in a prompt, a turn at work, nor in a dialog's words quoted above a prompt", () => {
    expect(dialogOf(CLAUDE)).toBeNull();
    expect(dialogOf(WORKING)).toBeNull();
    expect(dialogOf(QUOTED)).toBeNull();
    // Even right above its prompt.
    expect(dialogOf(QUOTED.replace("\n\n● Thor waits on the MCP question.\n", "\n"))).toBeNull();
    expect(dialogOf(`${LOGIN}\n\n${CLAUDE}`)).toBeNull();
    expect(dialogOf(CODEX, "codex")).toBeNull();
    // Claude Code's real "1 MCP server needs authentication" notice, above its prompt: not the MCP-selection dialog.
    expect(dialogOf(`${MCP_AUTH_NOTICE}\n\n${CLAUDE}`)).toBeNull();
    expect(dialogOf("")).toBeNull();
    // A CLI dummyPlane cannot read draws no dialog it knows.
    expect(dialogOf(MCP_ONE, "gemini")).toBeNull();
  });

  // Drawn after Gemini CLI's and Grok Build's sources, not seen on a screen: the CLIs are not installed here.
  it("reads Gemini CLI's questions by their options: a tool's permission, its folder question and its sign-in", () => {
    expect(dialogOf(GEMINI_PERMISSION, "gemini")).toEqual({
      kind: "permission",
      title: "? Shell rm -rf dist",
      detail: "rm -rf dist",
      question: "Allow execution of: 'rm'?",
      options: ["1. Allow once", "2. Allow for this session", "3. Allow this command for all future sessions", "4. No, suggest changes (esc)"],
      selected: 0,
    });
    expect(dialogOf(GEMINI_TRUST, "gemini")).toMatchObject({ kind: "trust", title: "Do you trust the files in this folder?", options: ["1. Trust folder (repo)", "2. Trust parent folder (temp)", "3. Don't trust"], selected: 0 });
    expect(dialogOf(GEMINI_AUTH, "gemini")).toMatchObject({ kind: "login", title: "Get started", options: ["1. Sign in with Google", "2. Use Gemini API Key", "3. Vertex AI"], selected: 0 });
  });

  it("reads Grok Build's permission request by its rows, and its folder question by its words", () => {
    expect(dialogOf(GROK_PERMISSION, "grok")).toEqual({
      kind: "permission",
      title: "Bash command",
      detail: "cargo test --workspace",
      question: "Do you want to run this command?",
      options: ["1. Yes, proceed", "2. No, reject (type to add feedback)", "3. Always allow: cargo test"],
      selected: 0,
    });
    expect(dialogOf(GROK_TRUST, "grok")).toMatchObject({ kind: "trust", title: "Do you trust the contents of this directory?", options: ["1. Yes, proceed", "2. No, quit"] });
  });

  it("moves the cursor Gemini and Grok draw, and sees no dialog in a list a turn ended on nor in another CLI's screen", () => {
    expect(dialogOf(GEMINI_PERMISSION.replace("● 1. Allow once", "  1. Allow once").replace("│   2. Allow for this session", "│ ● 2. Allow for this session"), "gemini")?.selected).toBe(1);
    expect(dialogOf(GROK_PERMISSION.replace("1 (●) Yes", "1 (○) Yes").replace("3 (○) Always", "3 (●) Always"), "grok")?.selected).toBe(2);
    expect(dialogOf(GEMINI_LIST, "gemini")).toBeNull();
    // Each is read as its own CLI's only.
    expect(dialogOf(GEMINI_PERMISSION, "claude")).toBeNull();
    expect(dialogOf(GEMINI_PERMISSION, "grok")).toBeNull();
    expect(dialogOf(GROK_PERMISSION, "gemini")).toBeNull();
    expect(dialogOf(GROK_TRUST, "gemini")).toBeNull();
    // A turn that quotes the question higher up, under a prompt that is up.
    expect(dialogOf(`${GEMINI_TRUST}\n\n${GEMINI_LIST}`, "gemini")).toBeNull();
  });

  it("keeps each text on one line and short: it is typed into another agent's terminal", () => {
    const long = MCP_ONE.replace("supabase", "x".repeat(400));
    const read = dialogOf(long)!;
    expect(read.title.length).toBeLessThanOrEqual(160);
    expect(read.title.endsWith("…")).toBe(true);
    expect(read.title).not.toMatch(/\n/);
  });
});
