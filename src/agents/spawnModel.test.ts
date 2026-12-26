// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { Ladders } from "@/mission/router";
import { messages } from "@/i18n";
import { agentMessages } from "@/mcp/messages";
import { ladderText, routerLevels } from "./spawnModel";

vi.mock("@excalidraw/excalidraw", () => ({}));

describe("the ladders in words", () => {
  const SEND_X: Ladders = { claude: { extreme: { agent: "codex", model: "gpt-x" } } };

  it("words Claude's default ladder from the levels, never retyped", () => {
    expect(ladderText("claude", {})).toBe("low Haiku 5.5, medium Sonnet 5.6, high Opus 5.6, extreme Fable 5.2");
  });

  it("says a level sent to another agent by its model and the agent", () => {
    expect(ladderText("claude", SEND_X)).toBe("low Haiku 5.5, medium Sonnet 5.6, high Opus 5.6, extreme gpt-x on Codex");
  });

  it("says a rung with no model by the agent's own default", () => {
    expect(ladderText("claude", { claude: { extreme: { agent: "codex" } } })).toBe("low Haiku 5.5, medium Sonnet 5.6, high Opus 5.6, extreme Codex's own default model");
  });

  it("says a model of the CLI's own ladder by its name, the others by the CLI's own default", () => {
    const text = ladderText("codex", { codex: { faible: { agent: "codex", model: "gpt-mini" } } });
    expect(text.startsWith("low gpt-mini, medium ")).toBe(true);
    expect(text.split(", ")).toHaveLength(4);
  });

  it("says Claude's ladder, every other ladder the user set, and the other CLIs' own default", () => {
    const follow = `; ${messages(agentMessages).ladders.otherCli}`;
    expect(routerLevels({})).toBe(`on Claude low Haiku 5.5, medium Sonnet 5.6, high Opus 5.6, extreme Fable 5.2${follow}`);
    const set = routerLevels({ ...SEND_X, codex: { faible: { agent: "codex", model: "gpt-mini" } } });
    expect(set).toContain("on Claude low Haiku 5.5, medium Sonnet 5.6, high Opus 5.6, extreme gpt-x on Codex; on Codex low gpt-mini, ");
    expect(set).not.toContain("on Gemini");
    expect(set.endsWith(follow)).toBe(true);
  });
});
