// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { Fact } from "./ipc";
import { LearnedView } from "./LearnedView";
import { memoryChanged, memoryStore } from "./memoryStore";

vi.mock("sonner", () => ({ toast: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.parse("2026-12-12T12:00:00.000Z");
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

let disk: Record<string, Omit<Fact, "name" | "version">>;
let settings: Record<string, unknown>;
let asked: { command: string; args: Record<string, unknown> }[];
let host: HTMLElement;
let root: Root;

const versionOf = (name: string) => `v:${JSON.stringify(disk[name])}`;
const facts = (): Fact[] =>
  Object.keys(disk)
    .map((name) => ({ name, ...disk[name], version: versionOf(name) }))
    .sort((a, b) => b.at.localeCompare(a.at) || a.name.localeCompare(b.name));

function serve() {
  mockIPC((command, raw) => {
    const args = (raw ?? {}) as Record<string, unknown>;
    asked.push({ command, args });
    const name = args.name as string;
    switch (command) {
      case "memory_learned":
        return { facts: facts(), skipped: 0 };
      case "memory_write_fact": {
        const there = name in disk ? versionOf(name) : null;
        if (there !== args.expected) return { status: "conflict", disk: there };
        disk[name] = { by: args.by as string, at: args.at as string, about: args.about as string, text: args.text as string };
        return { status: "saved", version: versionOf(name) };
      }
      case "memory_remove_fact": {
        const there = name in disk ? versionOf(name) : null;
        if (there === null || there !== args.expected) return { status: "conflict", disk: there };
        const { text } = disk[name];
        delete disk[name];
        return { status: "removed", text };
      }
      case "get_setting":
        return settings[args.key as string] ?? null;
      case "set_setting":
        settings[args.key as string] = args.value;
        return null;
      default:
        return undefined;
    }
  });
}

async function settle() {
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
}
async function mount() {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<LearnedView projectId="p1" />));
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  disk = {
    "pnpm-shim-broken": { by: "Flash", at: ago(0.5), about: "tooling", text: "The pnpm shim is broken: run tsc through node." },
    "three-workers": { by: "Cyborg", at: ago(8), about: "Tests", text: "Run vitest with three workers." },
    "snapshots-rewritten": { by: "Flash", at: ago(2), about: "tests", text: "A full run rewrites two snapshot files." },
    "level-keys": { by: "Batman", at: ago(130), about: "routing", text: "The router's level keys are French." },
    "by-hand": { by: "", at: "", about: "", text: "Release notes come from the commit subjects." },
  };
  settings = { "memory.seen.p1": ago(1) };
  asked = [];
  serve();
  memoryStore.setState({ view: "learned", revision: 0 });
  vi.mocked(toast).mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
  vi.useRealTimers();
});

const sections = () => [...host.querySelectorAll<HTMLElement>("[data-about]")];
const row = (name: string) => host.querySelector<HTMLElement>(`[data-fact="${name}"]`)!;
const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const textButton = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text)!;
const click = (element: HTMLElement) => act(async () => element.click());
const commands = (name: string) => asked.filter((call) => call.command === name);

function type(target: HTMLInputElement | HTMLTextAreaElement, value: string) {
  return act(async () => {
    const proto = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(target, value);
    target.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("what agents learned", () => {
  it("lists the facts by subject, the newest first, with who saved each and when", async () => {
    await mount();
    expect(sections().map((section) => [section.dataset.about, [...section.querySelectorAll("[data-fact]")].map((li) => (li as HTMLElement).dataset.fact)])).toEqual([
      ["tooling", ["pnpm-shim-broken"]],
      ["tests", ["snapshots-rewritten", "three-workers"]],
      ["routing", ["level-keys"]],
      ["general", ["by-hand"]],
    ]);
    expect(row("pnpm-shim-broken").textContent).toContain("Flash · 2026-12-12");
    expect(row("by-hand").textContent).toContain("Written by hand");
    expect(host.querySelector("[data-total]")!.textContent).toBe("5 of 300 facts");
  });

  it("says the age of a fact older than ninety days, and of no other", async () => {
    await mount();
    expect(row("level-keys").querySelector("[data-old]")!.textContent).toContain("130 days old");
    expect(row("three-workers").querySelector("[data-old]")).toBeNull();
  });

  it("marks what was saved since the last look, once: the look itself is recorded", async () => {
    await mount();
    expect(row("pnpm-shim-broken").hasAttribute("data-fresh")).toBe(true);
    expect(row("pnpm-shim-broken").textContent).toContain("New since you last looked");
    expect(row("snapshots-rewritten").hasAttribute("data-fresh")).toBe(false);
    expect(settings["memory.seen.p1"]).toBe(new Date(NOW).toISOString());
  });

  it("marks nothing on a first visit", async () => {
    settings = {};
    await mount();
    expect(host.querySelector("[data-fresh]")).toBeNull();
    expect(settings["memory.seen.p1"]).toBe(new Date(NOW).toISOString());
  });

  it("searches the facts by their text, subject and author", async () => {
    await mount();
    const search = host.querySelector<HTMLInputElement>('input[aria-label="Search what agents learned"]')!;
    expect(search.placeholder).toBe("Search 5 facts…");
    await type(search, "flash snapshot");
    expect([...host.querySelectorAll("[data-fact]")].map((li) => (li as HTMLElement).dataset.fact)).toEqual(["snapshots-rewritten"]);
    await type(search, "nowhere");
    expect(host.textContent).toContain("No fact matches");
  });

  it("corrects a fact in place: its text and subject change, who found it and when stay", async () => {
    await mount();
    await click(button("Edit the fact three-workers"));
    const text = row("three-workers").querySelector<HTMLTextAreaElement>("textarea")!;
    expect(text.value).toBe("Run vitest with three workers.");
    await type(text, "Run vitest with --maxWorkers=3.");
    await type(row("three-workers").querySelector<HTMLInputElement>('input[aria-label="About"]')!, "Tooling");
    await click(textButton("Save"));
    await settle();
    expect(commands("memory_write_fact")[0].args).toEqual({
      projectId: "p1",
      name: "three-workers",
      by: "Cyborg",
      at: ago(8),
      about: "tooling",
      text: "Run vitest with --maxWorkers=3.",
      expected: expect.stringContaining("three workers"),
    });
    expect(row("three-workers").hasAttribute("data-editing")).toBe(false);
    expect(row("three-workers").closest<HTMLElement>("[data-about]")!.dataset.about).toBe("tooling");
  });

  it("refuses an empty fact and one over 500 characters, in words under the field", async () => {
    await mount();
    await click(button("Edit the fact three-workers"));
    const text = () => row("three-workers").querySelector<HTMLTextAreaElement>("textarea")!;
    await type(text(), "   ");
    await click(textButton("Save"));
    expect(row("three-workers").querySelector('[role="alert"]')!.textContent).toBe("A fact needs its text");
    await type(text(), "x".repeat(501));
    expect(row("three-workers").querySelector("[data-count]")!.textContent).toBe("501 / 500");
    await click(textButton("Save"));
    expect(row("three-workers").querySelector('[role="alert"]')!.textContent).toBe("501 characters: a fact holds 500 at most");
    expect(commands("memory_write_fact")).toEqual([]);
  });

  it("gives an edit up on Escape, and on Cancel", async () => {
    await mount();
    await click(button("Edit the fact three-workers"));
    const text = row("three-workers").querySelector<HTMLTextAreaElement>("textarea")!;
    await type(text, "Something else.");
    await act(async () => void text.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(row("three-workers").hasAttribute("data-editing")).toBe(false);
    expect(row("three-workers").textContent).toContain("Run vitest with three workers.");
    await click(button("Edit the fact three-workers"));
    await click(textButton("Cancel"));
    expect(row("three-workers").hasAttribute("data-editing")).toBe(false);
    expect(commands("memory_write_fact")).toEqual([]);
  });

  it("reads the list again when the fact changed on the disk meanwhile, and saves nothing over it", async () => {
    await mount();
    await click(button("Edit the fact three-workers"));
    disk["three-workers"].text = "Edited by an agent meanwhile.";
    await type(row("three-workers").querySelector<HTMLTextAreaElement>("textarea")!, "Mine.");
    await click(textButton("Save"));
    await settle();
    expect(disk["three-workers"].text).toBe("Edited by an agent meanwhile.");
    expect(row("three-workers").textContent).toContain("Edited by an agent meanwhile.");
  });

  it("deletes a fact with an Undo that writes it back as it was", async () => {
    await mount();
    const before = { ...disk["level-keys"] };
    await click(button("Delete the fact level-keys"));
    await settle();
    expect(disk).not.toHaveProperty("level-keys");
    expect(host.querySelector('[data-fact="level-keys"]')).toBeNull();
    expect(toast).toHaveBeenCalledWith("Fact deleted", expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) }));
    const { action } = vi.mocked(toast).mock.calls[0][1] as unknown as { action: { onClick: () => void } };
    await act(async () => {
      action.onClick();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await settle();
    expect(disk["level-keys"]).toEqual(before);
    expect(commands("memory_write_fact")[0].args).toMatchObject({ name: "level-keys", expected: null });
    expect(row("level-keys")).not.toBeNull();
  });

  it("shows a fact an agent just saved: the list reads again when the memory changes", async () => {
    await mount();
    disk["new-one"] = { by: "Thor", at: ago(0), about: "tests", text: "Saved while the tab was open." };
    await act(async () => memoryChanged());
    await settle();
    expect(row("new-one").textContent).toContain("Saved while the tab was open.");
  });

  it("says what the view would hold while it holds nothing, and the way to the instructions", async () => {
    disk = {};
    await mount();
    const empty = host.querySelector<HTMLElement>("[data-empty-pane]")!;
    expect(empty.textContent).toContain("Nothing learned yet");
    expect(empty.textContent).toContain("Agents save here what the next one would have to find again");
    await click(textButton("Write instructions"));
    expect(memoryStore.getState().view).toBe("instructions");
  });

  it("says what failed when the facts cannot be read, with the way to try again", async () => {
    let fail = true;
    mockIPC((command) => {
      if (command === "memory_learned") {
        if (fail) throw { kind: "invalidInput", message: "path refused: .dummyplane/memory/learned" };
        return { facts: facts(), skipped: 0 };
      }
      return null;
    });
    await mount();
    expect(host.textContent).toContain("Could not read what agents learned");
    expect(host.textContent).toContain("path refused");
    fail = false;
    await click(textButton("Refresh"));
    await settle();
    expect(row("pnpm-shim-broken")).not.toBeNull();
  });
});
