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
const stateOf = (scope: HTMLElement) => scope.querySelector("[data-save-state]")!.textContent;
const budget = () => host.querySelector<HTMLElement>("[data-budget]")!;
const writes = () => asked.filter((call) => call.command === "memory_write_instructions");
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text);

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
  it("shows this project's instructions and every project's, each under its own heading and where it is kept", async () => {
    await mount();
    expect(scopes().map((scope) => scope.querySelector("h3")!.textContent)).toEqual(["This project", "Every project"]);
    expect(projectField().value).toBe("Never touch the release workflow.");
    expect(globalField().value).toBe("Answer in short sentences.");
    expect(scopes()[0].textContent).toContain(".dummyplane/memory/instructions.md");
    expect(scopes()[1].textContent).toContain("Kept on this PC");
    // Nothing is said about saving before anything was typed.
    expect(scopes().map(stateOf)).toEqual(["", ""]);
    expect(writes()).toEqual([]);
  });

  it("says how much of the two a new session reads at launch, and when they pass it", async () => {
    await mount();
    expect(budget().textContent).toBe("59 of 4,000 characters read at launch");
    expect(budget().hasAttribute("data-over")).toBe(false);
    await type(projectField(), "x".repeat(4_100));
    expect(budget().getAttribute("data-over")).toBe("true");
    expect(budget().textContent).toContain("4,126 characters: a session reads the first 4,000 at launch");
  });

  it("saves the project's text when the field is left, over the version it read", async () => {
    await mount();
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
    await mount();
    await type(globalField(), "Never push without asking.");
    await leave(globalField());
    expect(asked.find((call) => call.command === "set_setting")?.args).toEqual({ key: "memory.instructions", value: "Never push without asking." });
    expect(writes()).toEqual([]);
    expect(stateOf(scopes()[1])).toBe("Saved");
  });

  it("saves on Ctrl+S, and after a pause in the typing", async () => {
    await mount();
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
    await mount();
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
    await mount();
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
    await mount();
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
    expect(globalField().value).toBe("Answer in short sentences.");
  });
});
