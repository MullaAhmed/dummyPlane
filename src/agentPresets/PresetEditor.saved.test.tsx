// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import AgentPresetsSection from "./AgentPresetsSection";
import { agentPresetsMessages } from "./messages";
import { markSaved, SAVED_MS, savedStore } from "./savedStore";
import { agentPresetsStore } from "./store";
import { presetsKey, type AgentPreset, type ProjectPresets } from "./types";

/**
 * The editor's foot (audit 3, copy row 59): a short resting line, "Saved. Running terminals offer a restart" for a few
 * seconds after a save, back to the resting line after them or at the next edit.
 */

vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PROJECT = "proj1";
const KEY = presetsKey(PROJECT);
const t = agentPresetsMessages;

let host: HTMLDivElement;
let root: Root;
let settings: Map<string, unknown>;

const preset = (id: string, name: string): AgentPreset => ({
  id,
  name,
  agent: "claude",
  model: null,
  effort: null,
  permission: null,
  skills: [],
  plugins: [],
  mcpServers: [],
  subagents: [],
  carriedMcpServers: [],
  instructions: "",
});

beforeEach(() => {
  settings = new Map([[KEY, { presets: [preset("a", "Alpha"), preset("b", "Beta")], defaultId: null, subagentDefaultId: null } satisfies ProjectPresets]]);
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case "get_setting":
        return settings.get(a.key as string) ?? null;
      case "set_setting":
        settings.set(a.key as string, structuredClone(a.value));
        return null;
      case "claude_extensions":
        return { skills: [], plugins: [], mcp: [], agents: [] };
      case "agent_preset_missing":
        return [];
      default:
        return undefined;
    }
  });
  projectsStore.setState({
    projects: [{ id: PROJECT, name: "Repo", path: "D:/repo", position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }],
    activeId: PROJECT,
    view: "project",
  });
  workspacesStore.setState({ workspaces: [], activeId: null });
  agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
  savedStore.setState({ at: {} });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
});

async function show() {
  await act(async () => root.render(<AgentPresetsSection />));
  await vi.waitFor(() => expect(host.querySelector("[data-preset-editor]")).not.toBeNull());
}

const footer = () => host.querySelector<HTMLElement>("[data-preset-footer]")!;
const nameField = () => host.querySelector<HTMLInputElement>("[data-preset-name] input")!;

/** Types into the name field as React reads it. */
async function typeIn(input: HTMLInputElement, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
/** Leaves the field: what saves it. */
const leave = (input: HTMLInputElement) => act(async () => void input.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));

describe("the preset editor's footer", () => {
  it("rests on one short line under the tabs: the same for every tab", async () => {
    await show();
    // What it says at rest has a subject: when a change takes effect (COPY-02).
    expect(footer().textContent).toBe("Changes save as you go; running terminals are offered a restart");
    // Beside the tabs, not in one of them: a tab's own change says it too.
    expect(footer().parentElement).toBe(host.querySelector("[data-preset-editor]"));
    expect(footer().getAttribute("role")).toBe("status");
    expect(footer().hasAttribute("data-saved")).toBe(false);
  });

  it("says Saved after a save, and the restart offer with it", async () => {
    await show();
    await typeIn(nameField(), "Alpha 2");
    await leave(nameField());
    await vi.waitFor(() => expect(footer().textContent).toBe("Saved. Running terminals offer a restart"));
    expect(footer().textContent).toBe(t.appliesSaved);
    expect(footer().hasAttribute("data-saved")).toBe(true);
    // And it was saved.
    expect((settings.get(KEY) as ProjectPresets).presets[0].name).toBe("Alpha 2");
  });

  it("is short: the hint stays under twelve words", () => {
    for (const line of [t.appliesNext, t.appliesSaved]) expect(line.split(/\s+/).length).toBeLessThan(12);
  });

  it("goes back to its resting line after a few seconds", async () => {
    await show();
    // A save that was made a moment before the end of its time.
    await act(async () => markSaved("a", Date.now() - SAVED_MS + 150));
    expect(footer().textContent).toBe(t.appliesSaved);
    await vi.waitFor(() => expect(footer().textContent).toBe(t.appliesNext), { timeout: 2000 });
  });

  it("goes back at the next edit, before its seconds are up", async () => {
    await show();
    await typeIn(nameField(), "Alpha 2");
    await leave(nameField());
    await vi.waitFor(() => expect(footer().textContent).toBe(t.appliesSaved));
    await typeIn(nameField(), "Alpha 3");
    expect(footer().textContent).toBe(t.appliesNext);
    // Leaving the field saves it: Saved again.
    await leave(nameField());
    await vi.waitFor(() => expect(footer().textContent).toBe(t.appliesSaved));
  });

  it("says nothing of a save that did not happen: a blank name is refused in place", async () => {
    await show();
    await typeIn(nameField(), "   ");
    await leave(nameField());
    await vi.waitFor(() => expect(host.querySelector('[data-preset-name] [role="alert"]')).not.toBeNull());
    expect(footer().textContent).toBe(t.appliesNext);
  });

  it("is not read for another preset: a save of Beta leaves Alpha's footer resting", async () => {
    await show();
    await act(async () => markSaved("b"));
    expect(footer().textContent).toBe(t.appliesNext);
  });

  it("does not keep an old Saved for an editor opened later", async () => {
    await act(async () => markSaved("a", Date.now() - SAVED_MS - 1000));
    await show();
    expect(footer().textContent).toBe(t.appliesNext);
  });
});
