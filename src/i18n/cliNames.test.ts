import { describe, expect, it } from "vitest";
import { sourceFiles } from "@/theme/cssBlocks";

/**
 * The lint of the agent-neutral copy (plan 3.8, rule 5): a string of the app that names a CLI (Claude, Codex, Gemini, Qwen,
 * Cursor, OpenCode, Aider, Ollama) is either a Claude-only mechanism or data, and says so here. It is a ratchet:
 * - a file not listed may name none;
 * - a listed file may name no more than its `max` strings, and the list fails while it holds more than the strings need,
 *   so it only shrinks as the strings are made neutral (`${cli}`, "agent");
 * - `TOTAL` is the sum, which a change to the list cannot raise without saying so.
 * The agent-facing texts (`mcp/messages.ts`, `prompts.rs`) go with AN-11; the overnight dialog's Codex lines with AN-53.
 */
const NAMES = /\b(Claude|Codex|Gemini|Qwen|Cursor|OpenCode|Aider|Ollama)\b/;

type Reason =
  /** Describes a Claude-only mechanism: its profile folders, its logs, its status line, claude.ai, its built-in sub-agents. */
  | "claude-feature"
  /** Read by the agents, not by people: neutral once the session's own CLI word is passed in (AN-11). */
  | "agent-facing"
  /** Says what one CLI really does: its sandbox, its sign-in. Neutral per CLI with the Fleet's CLIs (AN-53). */
  | "cli-specific"
  /** The name is the product: its label, its install, a list of the CLIs dummyPlane knows. */
  | "product-name"
  /** What a CLI's own screen shows, kept to test the readers of its questions. */
  | "fixture";

const ALLOWED: Record<string, { max: number; reason: Reason; why: string }> = {
  "accounts/messages.ts": { max: 4, reason: "claude-feature", why: "Claude's profile folders (CLAUDE_CONFIG_DIR)" },
  "agentPresets/messages.ts": { max: 2, reason: "claude-feature", why: "approving a project's MCP server and /plugin are Claude's own" },
  "agents/messages.ts": { max: 10, reason: "claude-feature", why: "Remote Control is Claude's (claude.ai); Ollama's own server and model names" },
  "canvas/messages.ts": { max: 10, reason: "claude-feature", why: "Claude's folder, settings, built-in skills and plugins, the claude.ai connectors" },
  "commands/catalog/messages.ts": { max: 2, reason: "product-name", why: "Launch Ollama, and the Claude accounts command (listed only where Claude is installed)" },
  "engine/messages.ts": { max: 2, reason: "claude-feature", why: "Continue as chat carries Claude's own conversations: another CLI's, or Claude on Ollama, stays a terminal" },
  "home/messages.ts": { max: 1, reason: "product-name", why: "the CLIs dummyPlane can install, as examples" },
  "mcp/messages.ts": { max: 30, reason: "agent-facing", why: "tool descriptions and refusals agents read: AN-11 takes the session's CLI word" },
  "mcp/conversationMessages.ts": { max: 2, reason: "agent-facing", why: "open_conversation opens Claude's saved sessions, and refuses one a running claude holds" },
  "mission/messages.ts": { max: 5, reason: "cli-specific", why: "the overnight dialog's Codex sandbox and Linear sign-in, and the scratch folder only Claude gets: AN-53, AN-44a" },
  "shell/messages.ts": { max: 3, reason: "claude-feature", why: "the router's note on Claude models; the label of the Codex terminals' delete check" },
  "usagePage/messages.ts": { max: 7, reason: "claude-feature", why: "the permission to use Claude's sign-in, and the sessions Claude keeps in its own folder" },
  "nodes/messages.ts": { max: 3, reason: "cli-specific", why: "a Codex terminal's card when its delete check is off, not yet seen to work, or missing as it was started by hand: Codex's hook alone cannot ask" },
  "agents/fullAutoMessages.ts": { max: 1, reason: "cli-specific", why: "Full auto's rules name the one browser it does not cover: Claude's own Chrome add-on" },
  "settings/messages.ts": { max: 1, reason: "cli-specific", why: "the hint of the Codex terminals' delete check: Codex's hook alone cannot ask" },
  "agents/dialogFixtures.ts": { max: 13, reason: "fixture", why: "what Claude's, Codex's, Gemini's and Grok Build's screens show" },
  "agents/installAgent.ts": { max: 1, reason: "product-name", why: "the title of an Ollama model's terminal" },
};

/** The files that are data about the CLIs: their names are the point. */
const DATA = new Set(["agents/catalog.ts", "agents/installCommands.ts", "agents/marks/paths.ts"]);

/** The most strings the list lets through: it only goes down. */
const TOTAL = 97;

/** Strings and JSX text of a file that name a CLI, comments and tests left out. */
function namingStrings(text: string): string[] {
  const found: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;
    const code = line.replace(/\{\/\*.*?\*\/\}/g, "").replace(/\/\*.*?\*\//g, "").replace(/\s\/\/.*$/, "");
    for (const [, , literal] of code.matchAll(/(["`])((?:(?!\1)[^\\]|\\.)*?)\1/g)) if (NAMES.test(literal)) found.push(literal);
    for (const [, jsx] of code.matchAll(/>([^<>{}]*[A-Za-z][^<>{}]*)</g)) if (NAMES.test(jsx)) found.push(jsx);
  }
  return found;
}

describe("the app's words name no CLI where any agent is meant", () => {
  const counts = new Map<string, number>();
  for (const [path, text] of Object.entries(sourceFiles())) {
    if (!/\.tsx?$/.test(path) || DATA.has(path)) continue;
    const found = namingStrings(text);
    if (found.length > 0) counts.set(path, found.length);
  }

  it("names a CLI in no file the list does not allow, and says why for each it does", () => {
    const unlisted = [...counts].filter(([path]) => !(path in ALLOWED)).map(([path, count]) => `${path}: ${count}`);
    expect(unlisted, "a string names a CLI: write \"agent\" or `${cli}`, or list the file with its reason").toEqual([]);
    for (const [path, entry] of Object.entries(ALLOWED)) expect(entry.why.length, `${path} says why`).toBeGreaterThan(10);
  });

  it("holds each file to its count, and the list only shrinks", () => {
    for (const [path, entry] of Object.entries(ALLOWED)) {
      const count = counts.get(path) ?? 0;
      expect(count, `${path} names more CLIs than its ${entry.reason} allowance: make the new strings neutral`).toBeLessThanOrEqual(entry.max);
      expect(count, `${path} names fewer: lower its max to ${count} (and TOTAL)`).toBe(entry.max);
    }
  });

  it("totals what the list allows", () => {
    const total = Object.values(ALLOWED).reduce((sum, entry) => sum + entry.max, 0);
    expect(total).toBe(TOTAL);
  });

  it("finds the strings it is meant to: a catalog line, a JSX text, and none in a comment", () => {
    expect(namingStrings('title: "Claude accounts",').length).toBe(1);
    expect(namingStrings("<span>Claude Code</span>").length).toBe(1);
    expect(namingStrings('// "Claude" in a comment').length).toBe(0);
    expect(namingStrings('{/* Named "Claude…" */}').length).toBe(0);
    expect(namingStrings('const id = "claude";').length).toBe(0);
  });
});
