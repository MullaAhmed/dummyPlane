import { describe, expect, it } from "vitest";
import { AGENT_IDS } from "@/ipc/pty";
import { blend, contrast } from "@/theme/colorMath";
import { cssBlock, readSource } from "@/theme/cssBlocks";
import type { ThemeChoice } from "@/app/theme";
import { AGENT_ORDER, AGENTS, AGENTS_WITHOUT_OPTIONS, defaultAgent, launchOrder } from "./catalog";
import { defaultAgentStore } from "./defaultAgent";
import { MARKS } from "./marks/paths";

describe("agent catalog", () => {
  it("describes every agent, in menu order", () => {
    expect(AGENT_ORDER).toEqual([...AGENT_IDS]);
    for (const id of AGENT_IDS) expect(AGENTS[id].label).not.toBe("");
  });

  it("picks Claude, then Codex, then Shell as the default agent", () => {
    const info = (...ids: string[]) =>
      AGENT_IDS.map((id) => ({ id, available: ids.includes(id) || id === "shell" || id === "custom" }));
    expect(defaultAgent(info("claude", "codex"))).toBe("claude");
    expect(defaultAgent(info("codex"))).toBe("codex");
    expect(defaultAgent(info())).toBe("shell");
    expect(defaultAgent([])).toBe("shell");
  });
});

describe("the order of the launch lists", () => {
  const info = (...ids: string[]) => AGENT_IDS.map((id) => ({ id, available: ids.includes(id) || id === "shell" || id === "custom" }));
  const reset = () => defaultAgentStore.setState({ choice: "last", last: null });

  it("puts the Default agent first, the other installed CLIs by name, those missing by name, then Ollama, Shell and Custom", () => {
    reset();
    expect(launchOrder(info("gemini", "codex", "claude"))).toEqual(["claude", "codex", "gemini", "aider", "cursor", "grok", "opencode", "qwen", "ollama", "shell", "custom"]);
  });

  it("leads with the CLI launched last, or the one fixed in Settings, wherever it stands in the catalog", () => {
    defaultAgentStore.setState({ choice: "last", last: "qwen" });
    expect(launchOrder(info("claude", "qwen")).slice(0, 2)).toEqual(["qwen", "claude"]);
    defaultAgentStore.setState({ choice: "aider", last: "qwen" });
    expect(launchOrder(info("claude", "qwen", "aider")).slice(0, 3)).toEqual(["aider", "claude", "qwen"]);
    reset();
  });

  it("lists no CLI first on a machine with none: by name, Ollama then Shell last", () => {
    reset();
    expect(launchOrder(info())).toEqual(["aider", "claude", "codex", "cursor", "gemini", "grok", "opencode", "qwen", "ollama", "shell", "custom"]);
  });

  it("orders only the agents a list offers: the ones that start without options", () => {
    reset();
    expect(launchOrder(info("gemini", "claude"), AGENTS_WITHOUT_OPTIONS)).toEqual(["claude", "gemini", "aider", "codex", "cursor", "grok", "opencode", "qwen", "shell"]);
  });
});

it("lists the agents that start without options, in catalog order", () => {
  expect(AGENTS_WITHOUT_OPTIONS).toEqual(["claude", "codex", "gemini", "qwen", "cursor", "grok", "opencode", "aider", "shell"]);
});

describe("an agent's mark carries it at 3:1 on every ground it sits on, in every palette (WCAG 1.4.11, P2 #21)", () => {
  const tokens = readSource("theme/tokens.css");
  const PALETTES = {
    calm: ':root[data-palette="calm"]',
    electric: ':root[data-palette="electric"]',
    expressive: ':root, :root[data-palette="expressive"]',
    glass: ':root[data-palette="glass"]',
  } as const;
  // One parse of tokens.css per palette, not one per agent: the stylesheet is long and a test times out at 5 s.
  const blocks = new Map<string, Record<string, string>>();
  const groundsOf = (selector: string, tint: string) => {
    if (!blocks.has(selector)) blocks.set(selector, cssBlock(tokens, selector));
    const t = blocks.get(selector)!;
    return {
      text: t["--dp-text"],
      grounds: {
        surface: t["--dp-surface"],
        card: t["--dp-card"],
        head: t["--dp-terminal-head"],
        // The agent menu's and Go to's chip: the tint at 18 % over the surface.
        chip: blend(t["--dp-surface"], tint, 0.18),
      },
    };
  };

  it.each(Object.entries(PALETTES))("%s: the vendor's colour where it reads on every ground, else the ink, never a colour that fades", (palette, selector) => {
    for (const [id, spec] of Object.entries(MARKS)) {
      const { text, grounds } = groundsOf(selector, AGENTS[id as keyof typeof AGENTS].tint);
      for (const [ground, color] of Object.entries(grounds)) {
        // The ink is the page's text: it reads wherever the page's text does.
        expect(contrast(text, color), `${id} ink on ${ground}`).toBeGreaterThanOrEqual(3);
        if (spec.brand && spec.brandOn.includes(palette as ThemeChoice)) expect(contrast(spec.brand, color), `${id} brand on ${ground}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("lists a scheme as one the brand colour reads on only when it does, so the ink is never taken where the colour would read", () => {
    for (const [id, spec] of Object.entries(MARKS)) {
      if (!spec.brand) {
        expect(spec.brandOn, id).toEqual([]);
        continue;
      }
      for (const [palette, selector] of Object.entries(PALETTES)) {
        const { grounds } = groundsOf(selector, AGENTS[id as keyof typeof AGENTS].tint);
        const reads = Object.values(grounds).every((color) => contrast(spec.brand!, color) >= 3);
        // Listed exactly where the colour reads: the ink is never taken where the colour would, nor the colour where it fades.
        expect(spec.brandOn.includes(palette as ThemeChoice), `${id} on ${palette}`).toBe(reads);
      }
    }
  });
});
