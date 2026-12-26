// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { themeStore } from "@/app/theme";
import { AGENT_IDS, type AgentId } from "@/ipc/pty";
import { AGENTS } from "../catalog";
import { AgentMark } from "./AgentMark";
import { MARKS } from "./paths";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  themeStore.setState({ choice: "expressive" });
});
afterEach(() => host.remove());

async function draw(agent: AgentId, tone?: "auto" | "brand" | "ink") {
  const root = createRoot(host);
  await act(async () => root.render(<AgentMark agent={agent} tone={tone} className="size-4" />));
  const element = host.firstElementChild as SVGElement;
  return { element, unmount: () => act(async () => root.unmount()) };
}

describe("the mark of each agent's CLI", () => {
  it("draws every agent as a mark, a vendor's or a plain glyph, never nothing", async () => {
    for (const id of AGENT_IDS) {
      const { element, unmount } = await draw(id);
      expect(element.tagName.toLowerCase(), id).toBe("svg");
      expect(element.getAttribute("aria-hidden"), id).toBe("true");
      expect(element.querySelector("path"), id).not.toBeNull();
      await unmount();
    }
  });

  it("gives a vendor's mark its own box, so that opencode's 16 by 20 is never padded", async () => {
    const { element } = await draw("opencode");
    expect(element.getAttribute("viewBox")).toBe("4 2 16 20");
    expect(MARKS.claude!.viewBox).toBe("0 0 24 24");
  });

  it("draws two of a mark each with its own gradients: the first may stand where nothing is drawn", async () => {
    const root = createRoot(host);
    await act(async () => root.render(<><AgentMark agent="gemini" tone="brand" /><AgentMark agent="gemini" tone="brand" /></>));
    const ids = [...host.children].map((mark) => [...mark.querySelectorAll("linearGradient")].map((one) => one.id));
    expect(new Set(ids.flat()).size).toBe(6);
    [...host.children].forEach((mark, i) => {
      const used = [...mark.querySelectorAll("path")].map((path) => /^url\(#(.+)\)$/.exec(path.getAttribute("fill")!)?.[1]).filter(Boolean);
      expect(used).toEqual(ids[i]);
    });
    await act(async () => root.unmount());
  });

  it("keeps a plain glyph for the CLIs that have no mark: Aider's is a wordmark, Shell and Custom are no brand", async () => {
    for (const id of ["aider", "shell", "custom"] as const) {
      const { element, unmount } = await draw(id);
      expect(element.hasAttribute("data-agent-mark"), id).toBe(false);
      await unmount();
    }
  });

  it("draws the vendor's colour where it reads on the palette, and the ink where it does not", async () => {
    const claude = await draw("claude");
    expect(claude.element.getAttribute("data-tone")).toBe("brand");
    expect(claude.element.querySelector("path")!.getAttribute("fill")).toBe("#D97757");
    await claude.unmount();
    themeStore.setState({ choice: "calm" });
    const onCalm = await draw("claude");
    expect(onCalm.element.getAttribute("data-tone")).toBe("ink");
    expect(onCalm.element.querySelector("path")!.getAttribute("fill")).toBe("currentColor");
    await onCalm.unmount();
  });

  it("draws a single-colour vendor mark in the ink on every palette", async () => {
    for (const choice of ["calm", "expressive"] as const) {
      themeStore.setState({ choice });
      for (const id of ["cursor", "opencode", "ollama"] as const) {
        const { element, unmount } = await draw(id);
        expect(element.getAttribute("data-tone"), `${id} on ${choice}`).toBe("ink");
        await unmount();
      }
    }
  });

  it("lets a caller force the brand or the ink", async () => {
    themeStore.setState({ choice: "calm" });
    const forced = await draw("claude", "brand");
    expect(forced.element.getAttribute("data-tone")).toBe("brand");
    await forced.unmount();
    themeStore.setState({ choice: "expressive" });
    const ink = await draw("claude", "ink");
    expect(ink.element.getAttribute("data-tone")).toBe("ink");
    await ink.unmount();
  });

  it("lays a gradient mark's colours over its first path, and draws only that path in the ink", async () => {
    const brand = await draw("gemini");
    expect(brand.element.querySelectorAll("path")).toHaveLength(4);
    expect(brand.element.querySelectorAll("linearGradient")).toHaveLength(3);
    await brand.unmount();
    themeStore.setState({ choice: "calm" });
    const ink = await draw("gemini");
    const shown = [...ink.element.querySelectorAll("path")].filter((p) => p.getAttribute("display") !== "none");
    expect(shown).toHaveLength(1);
    expect(ink.element.querySelectorAll("linearGradient")).toHaveLength(0);
    await ink.unmount();
  });

  it("is what each agent's catalog Icon draws", async () => {
    const root = createRoot(host);
    const Icon = AGENTS.codex.Icon;
    await act(async () => root.render(<Icon className="size-4" />));
    expect(host.querySelector('[data-agent-mark="codex"]')).not.toBeNull();
    await act(async () => root.unmount());
  });

  it("names its source and licence for every vendor mark", () => {
    for (const [id, spec] of Object.entries(MARKS)) expect(spec.source, id).toMatch(/CC0|MIT/);
  });
});
