// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { Fact } from "./ipc";
import { LearnedView } from "./LearnedView";
import { memoryChanged, memoryStore } from "./memoryStore";
import { resetUnsavedFacts } from "./unsavedFact";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), info: vi.fn() }) }));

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
  resetUnsavedFacts();
  serve();
  memoryStore.setState({ view: "learned", revision: 0 });
  vi.mocked(toast.success).mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
  vi.useRealTimers();
});

const shown = (within: ParentNode = host) => [...within.querySelectorAll<HTMLElement>("[data-fact]")].map((li) => li.dataset.fact);
const section = (kind: "launch" | "onRequest") => host.querySelector<HTMLElement>(`[data-launch-section="${kind}"]`);
const subjects = () => [...host.querySelectorAll<HTMLElement>("[data-subjects] [data-subject]")].map((b) => [b.dataset.subject, b.textContent]);
const subject = (name: string) => host.querySelector<HTMLButtonElement>(`[data-subject="${name}"]`)!;
const part = (name: string, key: string) => row(name).querySelector(`[data-meta-part="${key}"]`)?.textContent ?? null;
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

const openMenu = (trigger: HTMLElement) =>
  act(async () => void trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, pointerType: "mouse" })));
const press = (target: HTMLElement, key: string) =>
  act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

/** Facts whose launch lines are 482 characters: twelve fit in the 6,000 a launch reads, the rest are on request. */
function longFacts(count: number) {
  disk = {};
  for (let index = 0; index < count; index++) disk[`long-${index}`] = { by: "", at: ago(index + 1), about: "", text: "x".repeat(480) };
}

describe("what agents learned", () => {
  it("lists the facts the newest first, each led by its own first words, with who saved it and when", async () => {
    await mount();
    expect(shown()).toEqual(["pnpm-shim-broken", "snapshots-rewritten", "three-workers", "level-keys", "by-hand"]);
    expect(row("pnpm-shim-broken").querySelector("[data-head]")!.textContent).toBe("The pnpm shim is broken:");
    expect(row("pnpm-shim-broken").textContent).toContain("The pnpm shim is broken: run tsc through node.");
    expect([part("pnpm-shim-broken", "about"), part("pnpm-shim-broken", "by"), part("pnpm-shim-broken", "day")]).toEqual(["tooling", "Flash", "2026-12-12"]);
    expect(part("by-hand", "by")).toBe("Written by hand");
    expect(part("by-hand", "about")).toBe("general");
    expect(host.querySelector("[data-total]")!.textContent).toBe("5 of 300 facts");
    expect(host.querySelector("[data-shown]")!.textContent).toBe("5 facts");
  });

  it("sets code, paths and constants in the mono face", async () => {
    disk = { paths: { by: "Flash", at: ago(1), about: "tooling", text: "Run `tsc -b` from D:/temp/x/y.ts and set PYTHONUTF8=1 first." } };
    await mount();
    expect([...row("paths").querySelectorAll("code")].map((code) => code.textContent)).toEqual(["tsc -b", "D:/temp/x/y.ts", "PYTHONUTF8=1"]);
    expect(row("paths").textContent).toContain("Run tsc -b from D:/temp/x/y.ts and set PYTHONUTF8=1 first.");
  });

  it("says the age of a fact older than ninety days, and of no other", async () => {
    await mount();
    expect(part("level-keys", "old")).toBe("130 days old");
    expect(part("three-workers", "old")).toBeNull();
  });

  it("parts the facts a new session reads at launch from those agents read on request", async () => {
    longFacts(14);
    const atLaunch = Array.from({ length: 12 }, (_, index) => `long-${index}`);
    await mount();
    expect(shown(section("launch")!)).toEqual(atLaunch);
    expect(shown(section("onRequest")!)).toEqual(["long-12", "long-13"]);
    expect(section("launch")!.textContent).toContain("Every new agent starts with these: the newest, up to 20 facts or 6,000 characters");
    expect(section("onRequest")!.textContent).toContain("Agents read these when they call the memory tool");
    // The order turns the list round, not what a launch reads.
    await click(textButton("Oldest"));
    expect(shown(section("launch")!)).toEqual([...atLaunch].reverse());
    expect(shown(section("onRequest")!)).toEqual(["long-13", "long-12"]);
  });

  it("files the subjects in a rail, the fullest first, and shows one when picked", async () => {
    await mount();
    expect(subjects()).toEqual([
      ["", "All subjects5"],
      ["tests", "tests2"],
      ["general", "general1"],
      ["routing", "routing1"],
      ["tooling", "tooling1"],
    ]);
    expect(subject("").getAttribute("aria-current")).toBe("true");
    await click(subject("tests"));
    expect(shown()).toEqual(["snapshots-rewritten", "three-workers"]);
    expect(subject("tests").getAttribute("aria-current")).toBe("true");
    // Under a subject, the rows do not repeat it.
    expect(part("three-workers", "about")).toBeNull();
    expect(host.querySelector("[data-shown]")!.textContent).toBe("2 facts");
    await click(subject(""));
    expect(shown()).toHaveLength(5);
  });

  it("puts the oldest first on request, the undated still last", async () => {
    await mount();
    await click(textButton("Oldest"));
    expect(shown()).toEqual(["level-keys", "three-workers", "snapshots-rewritten", "pnpm-shim-broken", "by-hand"]);
  });

  it("opens a long fact whole, and folds it again", async () => {
    const height = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(120);
    const shownHeight = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(40);
    try {
      await mount();
      const more = row("three-workers").querySelector<HTMLButtonElement>("[data-fact-expand]")!;
      expect(more.textContent).toBe("Show all");
      expect(more.getAttribute("aria-expanded")).toBe("false");
      await click(more);
      expect(row("three-workers").hasAttribute("data-expanded")).toBe(true);
      expect(row("three-workers").querySelector("[data-fact-expand]")!.textContent).toBe("Show less");
      await click(row("three-workers").querySelector<HTMLButtonElement>("[data-fact-expand]")!);
      expect(row("three-workers").hasAttribute("data-expanded")).toBe(false);
    } finally {
      height.mockRestore();
      shownHeight.mockRestore();
    }
  });

  it("offers no Show all for a fact that fits", async () => {
    await mount();
    expect(host.querySelector("[data-fact-expand]")).toBeNull();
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
    // The rail counts what the search keeps.
    expect(subjects()[0]).toEqual(["", "All subjects1"]);
    expect(subjects().find(([name]) => name === "tests")).toEqual(["tests", "tests1"]);
    await type(search, "nowhere");
    expect(host.textContent).toContain("No fact matches");
  });

  it("corrects a fact in place: its text and subject change, who found it and when stay", async () => {
    await mount();
    await click(button("Edit the fact three-workers"));
    const text = row("three-workers").querySelector<HTMLTextAreaElement>("textarea")!;
    expect(text.value).toBe("Run vitest with three workers.");
    await type(text, "Run vitest with --maxWorkers=3.");
    await type(row("three-workers").querySelector<HTMLInputElement>('input[aria-label="Subject"]')!, "Tooling");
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
    expect(part("three-workers", "about")).toBe("tooling");
  });

  it("moves a fact to another subject from its menu, with an Undo", async () => {
    await mount();
    await openMenu(button("Move the fact three-workers"));
    const items = [...document.querySelectorAll<HTMLElement>("[data-move-to]")].map((item) => item.dataset.moveTo);
    // Every subject but its own, the fullest first.
    expect(items).toEqual(["general", "routing", "tooling"]);
    await act(async () => document.querySelector<HTMLElement>('[data-move-to="routing"]')!.click());
    await settle();
    expect(commands("memory_write_fact")[0].args).toMatchObject({ name: "three-workers", by: "Cyborg", at: ago(8), about: "routing", text: "Run vitest with three workers." });
    expect(part("three-workers", "about")).toBe("routing");
    expect(toast.success).toHaveBeenCalledWith("Fact moved to routing", expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) }));
    const { action } = vi.mocked(toast.success).mock.calls[0][1] as unknown as { action: { onClick: () => void } };
    await act(async () => {
      action.onClick();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await settle();
    expect(disk["three-workers"].about).toBe("Tests");
  });

  it("keeps a fact's subject when the new one is left blank", async () => {
    await mount();
    await openMenu(button("Move the fact level-keys"));
    await act(async () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((item) => item.textContent === "New subject…")!.click());
    await settle();
    await press(row("level-keys").querySelector<HTMLInputElement>('input[aria-label="Subject"]')!, "Enter");
    await settle();
    expect(disk["level-keys"].about).toBe("routing");
  });

  it("sets a fact that gives no lead in the text's ink, not the quieter one", async () => {
    await mount();
    const text = row("three-workers").querySelector("p")!;
    expect(text.querySelector("[data-head]")).toBeNull();
    expect(text.querySelector(".text-dp-text-2")).toBeNull();
    expect(text.querySelector(".text-dp-text")!.textContent).toBe("Run vitest with three workers.");
  });

  it("files a fact under a new subject: the edit opens on its subject, empty", async () => {
    await mount();
    await openMenu(button("Move the fact level-keys"));
    await act(async () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((item) => item.textContent === "New subject…")!.click());
    await settle();
    const about = row("level-keys").querySelector<HTMLInputElement>('input[aria-label="Subject"]')!;
    expect(about.value).toBe("");
    expect(document.activeElement).toBe(about);
    await type(about, "Release");
    await press(about, "Enter");
    await settle();
    expect(disk["level-keys"].about).toBe("release");
  });

  it("renames a subject: every fact of it moves, in one toast with one Undo", async () => {
    await mount();
    await click(host.querySelector<HTMLButtonElement>('[data-subject-rename="tests"]')!);
    const name = host.querySelector<HTMLInputElement>('input[aria-label="New name for tests"]')!;
    expect(name.value).toBe("tests");
    await type(name, "Testing");
    await press(name, "Enter");
    await settle();
    expect([disk["three-workers"].about, disk["snapshots-rewritten"].about]).toEqual(["testing", "testing"]);
    expect([disk["three-workers"].by, disk["three-workers"].at]).toEqual(["Cyborg", ago(8)]);
    expect(subjects().map(([about]) => about)).toEqual(["", "testing", "general", "routing", "tooling"]);
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith("2 facts moved to testing", expect.anything());
    const { action } = vi.mocked(toast.success).mock.calls[0][1] as unknown as { action: { onClick: () => void } };
    await act(async () => {
      action.onClick();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await settle();
    expect([disk["three-workers"].about, disk["snapshots-rewritten"].about]).toEqual(["Tests", "tests"]);
  });

  it("merges a subject into one it is renamed as, and says so first", async () => {
    await mount();
    await click(subject("tests"));
    await click(host.querySelector<HTMLButtonElement>('[data-subject-rename="tests"]')!);
    const name = host.querySelector<HTMLInputElement>('input[aria-label="New name for tests"]')!;
    await type(name, "routing");
    expect(host.querySelector("[data-subjects]")!.textContent).toContain("Merges into routing, which holds 1 fact");
    await press(name, "Enter");
    await settle();
    expect(subjects()).toContainEqual(["routing", "routing3"]);
    // The rail follows the subject it was on.
    expect(subject("routing").getAttribute("aria-current")).toBe("true");
  });

  it("gives a rename up on Escape", async () => {
    await mount();
    await click(host.querySelector<HTMLButtonElement>('[data-subject-rename="tests"]')!);
    const name = host.querySelector<HTMLInputElement>('input[aria-label="New name for tests"]')!;
    await type(name, "other");
    await press(name, "Escape");
    expect(host.querySelector('input[aria-label="New name for tests"]')).toBeNull();
    expect(commands("memory_write_fact")).toEqual([]);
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
    // What was typed stays; Cancel shows the fact as it is now.
    expect(row("three-workers").querySelector("textarea")!.value).toBe("Mine.");
    expect(row("three-workers").querySelector('[role="alert"]')).not.toBeNull();
    await click(textButton("Cancel"));
    expect(row("three-workers").textContent).toContain("Edited by an agent meanwhile.");
  });

  it("deletes a fact with an Undo that writes it back as it was", async () => {
    await mount();
    const before = { ...disk["level-keys"] };
    await click(button("Delete the fact level-keys"));
    await settle();
    expect(disk).not.toHaveProperty("level-keys");
    expect(host.querySelector('[data-fact="level-keys"]')).toBeNull();
    expect(toast.success).toHaveBeenCalledWith("Fact deleted", expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) }));
    const { action } = vi.mocked(toast.success).mock.calls[0][1] as unknown as { action: { onClick: () => void } };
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
    await act(async () => memoryChanged("p1"));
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

describe("a fact left unsaved", () => {
  const field = () => host.querySelector<HTMLTextAreaElement>("[data-editing] textarea");
  const leaveAndComeBack = async () => {
    await act(async () => root.unmount());
    host.remove();
    await mount();
  };

  it("is still being edited on coming back, the caret at its end, until it is given up", async () => {
    await mount();
    await click(button("Edit the fact three-workers"));
    await type(field()!, "Run vitest with four workers.");
    await leaveAndComeBack();
    expect(field()?.value).toBe("Run vitest with four workers.");
    expect(field()?.selectionStart).toBe(field()!.value.length);
    await click(textButton("Cancel"));
    await leaveAndComeBack();
    expect(field()).toBeNull();
    expect(commands("memory_write_fact")).toEqual([]);
  });

  it("says the fact was rewritten meanwhile before the text may be saved over it", async () => {
    await mount();
    await click(button("Edit the fact three-workers"));
    await type(field()!, "Run vitest with four workers.");
    disk["three-workers"] = { ...disk["three-workers"], text: "Run vitest with two workers." };
    await leaveAndComeBack();
    expect(field()?.value).toBe("Run vitest with four workers.");
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    await click(textButton("Save"));
    await settle();
    expect(disk["three-workers"].text).toBe("Run vitest with four workers.");
    await leaveAndComeBack();
    expect(field()).toBeNull();
  });
});
