// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { forgetNotesSessions, notesSession } from "@/notes/notesSession";
import { dropAllTabs } from "@/studio/studioStore";
import { memoryStore } from "./memoryStore";
import MemoryWorkspace from "./MemoryWorkspace";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
// The Suggestions view's answers open editors and agents on the canvas: that whole chain is not what this test is about.
vi.mock("@/suggestions/analyst", () => ({ startHarnessReview: vi.fn(() => Promise.resolve()) }));
vi.mock("@/suggestions/accept", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let settings: Record<string, unknown>;
let host: HTMLElement;
let root: Root;

function serve() {
  mockIPC((command, raw) => {
    const args = (raw ?? {}) as Record<string, unknown>;
    switch (command) {
      case "get_setting":
        return settings[args.key as string] ?? null;
      case "set_setting":
        settings[args.key as string] = args.value;
        return null;
      case "memory_instructions":
        return { text: "Never touch the release workflow.", version: "v1" };
      case "memory_learned":
        return { facts: [{ name: "a-fact", by: "Flash", at: "2026-12-11T10:00:00.000Z", about: "tests", text: "Run vitest with three workers.", version: "v1" }], skipped: 0 };
      case "notes_all":
        return { notes: [{ name: "Auth", text: "# Auth", version: "v:auth" }], skipped: 0 };
      case "notes_read":
        return { text: "# Auth", version: "v:auth" };
      case "notes_version":
        return "v:auth";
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
  await act(async () => root.render(<MemoryWorkspace projectId="p1" />));
  await settle();
}

beforeEach(() => {
  settings = {};
  serve();
  forgetNotesSessions();
  memoryStore.setState({ view: null, revision: 0 });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  dropAllTabs();
  clearMocks();
});

const tabs = () => [...host.querySelectorAll<HTMLElement>('[role="tablist"][aria-label="What the memory holds"] [role="tab"]')];
const chosen = () => tabs().find((tab) => tab.getAttribute("aria-selected") === "true")?.textContent;
const pick = (text: string) => act(async () => tabs().find((tab) => tab.textContent === text)!.click());

describe("the Memory tab", () => {
  it("is headed by its name and its views, and opens on the overview the first time", async () => {
    await mount();
    expect(host.querySelector("[data-memory] h2")!.textContent).toBe("Memory");
    expect(tabs().map((tab) => tab.textContent)).toEqual(["Overview", "Instructions", "Learned", "Notes", "Suggestions"]);
    expect(chosen()).toBe("Overview");
    expect(host.querySelector("[data-memory-overview]")).not.toBeNull();
  });

  it("goes from the overview into each part", async () => {
    await mount();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-overview-row="learned"]')!.click());
    await settle();
    expect(chosen()).toBe("Learned");
    expect(host.querySelector("[data-memory-learned]")).not.toBeNull();
    await pick("Overview");
    await settle();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-overview-row="instructions"]')!.click());
    await settle();
    expect(chosen()).toBe("Instructions");
    expect(settings["memory.view"]).toBe("instructions");
  });

  it("mounts only the view on screen: the notes' save key and disk watch are theirs alone", async () => {
    await mount();
    expect(host.querySelector("[data-notes]")).toBeNull();
    expect(host.querySelector("[data-memory-learned]")).toBeNull();
    await pick("Learned");
    await settle();
    expect(host.querySelector("[data-memory-learned]")!.textContent).toContain("Run vitest with three workers.");
    expect(host.querySelector("[data-memory-instructions]")).toBeNull();
    await pick("Notes");
    await settle();
    // The notes are the page they were, whole, with their own views.
    expect(host.querySelector("[data-notes]")!.querySelector('[data-note="Auth"]')).not.toBeNull();
    expect([...host.querySelectorAll('[data-notes] [role="tab"]')].map((tab) => tab.textContent)).toEqual(["Edit", "Read", "Graph"]);
    expect(host.querySelector("[data-memory-learned]")).toBeNull();
  });

  it("opens where it was left, in this session or the last", async () => {
    settings["memory.view"] = "learned";
    await mount();
    expect(chosen()).toBe("Learned");
    await pick("Notes");
    expect(settings["memory.view"]).toBe("notes");
    expect(memoryStore.getState().view).toBe("notes");
  });

  it("reads a saved view that is no view as none", async () => {
    settings["memory.view"] = "graph";
    await mount();
    expect(chosen()).toBe("Overview");
  });

  it("comes back on a note left modified, where it was being written", async () => {
    settings["memory.view"] = "learned";
    const session = notesSession("p1");
    await session.getState().open("Auth");
    session.getState().edit("# Auth, edited");
    await mount();
    expect(chosen()).toBe("Notes");
    expect(host.querySelector("[data-notes] [data-dirty]")).not.toBeNull();
  });
});
