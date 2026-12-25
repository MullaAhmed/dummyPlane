// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { InstructionsView } from "./InstructionsView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The project's file, null while there is none, and the setting that keeps every project's. */
let file: string | null;
let global: unknown;
let asked: { command: string; args: Record<string, unknown> }[];
let host: HTMLElement;
let root: Root;

const versionOf = (text: string | null) => (text === null ? null : `v:${text}`);

function serve() {
  mockIPC((command, raw) => {
    const args = (raw ?? {}) as Record<string, unknown>;
    asked.push({ command, args });
    if (command === "memory_instructions") return file === null ? null : { text: file, version: versionOf(file) };
    if (command === "memory_write_instructions") {
      if (versionOf(file) !== args.expected) return { status: "conflict", disk: versionOf(file) };
      file = args.text as string;
      return { status: "saved", version: versionOf(file) };
    }
    if (command === "get_setting") return args.key === "memory.instructions" ? global : null;
    if (command === "set_setting") {
      global = args.value;
      return null;
    }
    return undefined;
  });
}

async function settle() {
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
}
async function mount() {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<InstructionsView projectId="p1" />));
  await settle();
}

beforeEach(() => {
  file = "Never touch the release workflow.";
  global = "Answer in short sentences.";
  asked = [];
  serve();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
  vi.useRealTimers();
});

const field = (label: string) => host.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`)!;
const projectField = () => field("Instructions for this project");
const globalField = () => field("Instructions for every project");
const scopes = () => [...host.querySelectorAll<HTMLElement>("[data-scope]")];
const scope = (id: "project" | "global") => host.querySelector<HTMLElement>(`[data-scope="${id}"]`)!;
const stateOf = (scope: HTMLElement) => scope.querySelector("[data-save-state]")!.textContent;
const total = () => host.querySelector<HTMLElement>("[data-launch-total]")!;
const budgetOf = (id: "project" | "global") => scope(id).querySelector<HTMLElement>("[data-budget]");
const writes = () => asked.filter((call) => call.command === "memory_write_instructions");
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text);
const tab = (id: "project" | "global", name: "Edit" | "Preview") => [...scope(id).querySelectorAll<HTMLButtonElement>("[role=tab]")].find((b) => b.textContent === name)!;
const show = (id: "project" | "global", name: "Edit" | "Preview") =>
  act(async () => {
    tab(id, name).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
/** Mounted with both scopes in Edit: written instructions open in Preview. */
async function mountEditing() {
  await mount();
  if (!host.querySelector('[data-scope="project"] textarea')) await show("project", "Edit");
  if (!host.querySelector('[data-scope="global"] textarea')) await show("global", "Edit");
}

function type(target: HTMLTextAreaElement, value: string) {
  return act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(target, value);
    target.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const leave = (target: HTMLTextAreaElement) =>
  act(async () => {
    target.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

describe("the instructions view", () => {
  it("shows this project's instructions, then every project's, each under its own heading and where it is kept", async () => {
    await mountEditing();
    expect(scopes().map((scope) => scope.querySelector("h3")!.textContent)).toEqual(["This project", "Every project"]);
    expect(projectField().value).toBe("Never touch the release workflow.");
    expect(globalField().value).toBe("Answer in short sentences.");
    expect(scopes()[0].textContent).toContain(".dummyplane/memory/instructions.md");
    expect(scopes()[1].textContent).toContain("Kept on this PC");
    // Nothing is said about saving before anything was typed.
    expect(scopes().map(stateOf)).toEqual(["", ""]);
    expect(writes()).toEqual([]);
  });

  it("opens written instructions as Markdown to read, and empty ones to write", async () => {
    file = "# Rules\n\n- **Never** push";
    global = "";
    await mount();
    expect(tab("project", "Preview").getAttribute("aria-selected")).toBe("true");
    expect(scope("project").querySelector("[data-preview] h1")?.textContent).toBe("Rules");
    expect(scope("project").querySelector("[data-preview] strong")?.textContent).toBe("Never");
    expect(host.querySelector('[data-scope="project"] textarea')).toBeNull();
    expect(tab("global", "Edit").getAttribute("aria-selected")).toBe("true");
    expect(globalField().value).toBe("");
  });

  it("keeps the draft across Edit and Preview, and saves it when the field is left for the preview", async () => {
    await mountEditing();
    await type(projectField(), "# Ask\n\nBefore a migration.");
    await leave(projectField());
    await show("project", "Preview");
    expect(file).toBe("# Ask\n\nBefore a migration.");
    expect(scope("project").querySelector("[data-preview] h1")?.textContent).toBe("Ask");
    await show("project", "Edit");
    expect(projectField().value).toBe("# Ask\n\nBefore a migration.");
  });

  it("says how much of the two a new session reads at launch, and how much of each field", async () => {
    await mountEditing();
    expect(total().textContent).toBe("59 of 4,000 characters read at the start, every project's first");
    expect(total().hasAttribute("data-over")).toBe(false);
    expect(budgetOf("project")!.textContent).toBe("33 characters, read whole at the start");
    expect(budgetOf("global")!.textContent).toBe("26 characters, read whole at the start");
    // Past the budget: every project's are read first, so this project's are cut.
    await type(projectField(), "x".repeat(4_100));
    expect(total().getAttribute("data-over")).toBe("true");
    expect(total().textContent).toBe("4,000 of 4,000 characters read at the start, every project's first");
    expect(budgetOf("project")!.textContent).toBe("4,100 characters: a new agent reads up to the first 3,974, cut at a paragraph, the rest on request");
    expect(budgetOf("project")!.hasAttribute("data-cut")).toBe(true);
    expect(budgetOf("global")!.hasAttribute("data-cut")).toBe(false);
    // Every project's alone fill it: none of this project's is read at the start.
    await type(projectField(), "Short.");
    await type(globalField(), "y".repeat(4_000));
    expect(budgetOf("project")!.textContent).toBe("6 characters: every project's take all of it, so these are read on request only");
    expect(budgetOf("global")!.textContent).toBe("4,000 characters, read whole at the start");
    // An empty field says nothing.
    await type(projectField(), "");
    expect(budgetOf("project")).toBeNull();
  });

  it("saves the project's text when the field is left, over the version it read", async () => {
    await mountEditing();
    await type(projectField(), "Ask before a migration.");
    expect(stateOf(scopes()[0])).toBe("Unsaved changes");
    await leave(projectField());
    expect(writes()).toHaveLength(1);
    expect(writes()[0].args).toEqual({ projectId: "p1", text: "Ask before a migration.", expected: "v:Never touch the release workflow." });
    expect(stateOf(scopes()[0])).toBe("Saved");
    // Left again unchanged: nothing more is written.
    await leave(projectField());
    expect(writes()).toHaveLength(1);
  });

  it("creates the file the first time: nothing is expected on the disk", async () => {
    file = null;
    await mount();
    expect(projectField().value).toBe("");
    expect(projectField().placeholder).toContain("Never touch the release workflow");
    await type(projectField(), "First rule.");
    await leave(projectField());
    expect(writes()[0].args).toMatchObject({ text: "First rule.", expected: null });
    expect(file).toBe("First rule.");
  });

  it("saves every project's text as a setting of dummyPlane's, never in the repo", async () => {
    await mountEditing();
    await type(globalField(), "Never push without asking.");
    await leave(globalField());
    expect(asked.find((call) => call.command === "set_setting")?.args).toEqual({ key: "memory.instructions", value: "Never push without asking." });
    expect(writes()).toEqual([]);
    expect(stateOf(scopes()[1])).toBe("Saved");
  });

  it("saves on Ctrl+S, and after a pause in the typing", async () => {
    await mountEditing();
    await type(projectField(), "One.");
    await act(async () => {
      projectField().dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(file).toBe("One.");
    vi.useFakeTimers();
    await type(projectField(), "Two.");
    expect(file).toBe("One.");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_300);
    });
    expect(file).toBe("Two.");
  });

  it("never writes over a file that changed on the disk: the user picks which text stays", async () => {
    await mountEditing();
    await type(projectField(), "Mine.");
    file = "Changed by a git pull.";
    await leave(projectField());
    expect(file).toBe("Changed by a git pull.");
    expect(host.textContent).toContain("instructions.md changed on the disk since you opened it");
    // Keep mine: written over what the disk holds now.
    await act(async () => {
      button("Keep mine")!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(file).toBe("Mine.");
    expect(host.textContent).not.toContain("changed on the disk");
  });

  it("loads the disk's text over the draft when the user asks for it", async () => {
    await mountEditing();
    await type(projectField(), "Mine.");
    file = "Changed by a git pull.";
    await leave(projectField());
    await act(async () => {
      button("Load the disk's")!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(projectField().value).toBe("Changed by a git pull.");
    expect(file).toBe("Changed by a git pull.");
    expect(host.textContent).not.toContain("changed on the disk");
  });

  it("saves what was typed when the view goes, without asking", async () => {
    await mountEditing();
    await type(projectField(), "Typed, then the tab was left.");
    await act(async () => root.unmount());
    await settle();
    expect(file).toBe("Typed, then the tab was left.");
    root = createRoot(host);
  });

  it("says what failed when the instructions cannot be read, and keeps the other scope", async () => {
    mockIPC((command, raw) => {
      if (command === "memory_instructions") throw { kind: "invalidInput", message: "path refused: .dummyplane/memory" };
      if (command === "get_setting") return (raw as { key: string }).key === "memory.instructions" ? "Answer in short sentences." : null;
      return undefined;
    });
    await mount();
    expect(scopes()[0].textContent).toContain("Could not read the instructions");
    expect(scopes()[0].textContent).toContain("path refused");
    // No Edit or Preview over a text that could not be read.
    expect(scopes()[0].querySelector("[role=tab]")).toBeNull();
    await show("global", "Edit");
    expect(globalField().value).toBe("Answer in short sentences.");
  });
});
