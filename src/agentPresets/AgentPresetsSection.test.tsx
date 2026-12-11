// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { answerConfirm } from "@/components/confirm";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import AgentPresetsSection from "./AgentPresetsSection";
import { presetsIntentStore } from "./presetsIntentStore";
import { agentPresetsStore } from "./store";
import type { AgentPresetTemplate } from "./templates";
import { presetsKey, type AgentPreset, type PresetMissing, type ProjectPresets } from "./types";

vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PROJECT = "proj1";
const KEY = presetsKey(PROJECT);
const FOLDER = "D:/repo";

let host: HTMLDivElement;
let root: Root;
/** The database's settings, as the faked backend keeps them. */
let settings: Map<string, unknown>;
/** What `agent_preset_missing` answers, and what it was asked. */
let missingAnswer: PresetMissing[];
/** What `subagent_extras` (Codex's listing) and `agent_models` answer. */
let codexListing: { skills: unknown[]; mcpServers: unknown[]; plugins: unknown[] };
let codexModels: { id: string; label: string; efforts: string[]; defaultEffort: string | null }[];
let missingAsked: { cwd: unknown; preset: { mcpServers?: string[] } }[];

const preset = (id: string, name: string, patch: Partial<AgentPreset> = {}): AgentPreset => ({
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
  ...patch,
});

/** Saves presets under the project's key, as an earlier run of the app did. */
const seed = (presets: AgentPreset[], defaultId: string | null = null, subagentDefaultId: string | null = null) =>
  settings.set(KEY, { presets, defaultId, subagentDefaultId } satisfies ProjectPresets);
const saved = () => settings.get(KEY) as ProjectPresets;

beforeEach(() => {
  settings = new Map();
  missingAnswer = [];
  codexListing = { skills: [{ name: "imagegen", on: true }, { name: "pdf", on: true }], mcpServers: [{ name: "dummyplane", on: true, locked: "own" }], plugins: [] };
  codexModels = [{ id: "gpt-6-sol", label: "GPT-6-Sol", efforts: ["low", "high", "ultra"], defaultEffort: "low" }];
  missingAsked = [];
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case "get_setting":
        return settings.get(a.key as string) ?? null;
      case "set_setting":
        settings.set(a.key as string, structuredClone(a.value));
        return null;
      case "keep_setting":
        return null;
      case "claude_extensions":
        return { skills: [], plugins: [], mcp: [], agents: [] };
      case "subagent_extras":
        return codexListing;
      case "agent_models":
        return codexModels;
      case "agent_preset_missing":
        missingAsked.push({ cwd: a.cwd, preset: a.preset as { mcpServers?: string[] } });
        return missingAnswer;
      default:
        return undefined;
    }
  });
  projectsStore.setState({
    projects: [{ id: PROJECT, name: "Repo", path: FOLDER, position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }],
    activeId: PROJECT,
    view: "project",
  });
  workspacesStore.setState({ workspaces: [], activeId: null });
  agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  answerConfirm(false);
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
});

async function show(templates?: readonly AgentPresetTemplate[]) {
  await act(async () =>
    root.render(
      <>
        <AgentPresetsSection templates={templates} />
        <ConfirmDialog />
      </>,
    ),
  );
  // Read: the list, or with none yet the one message and its two ways to make one.
  await vi.waitFor(() => expect(host.querySelector('ul[aria-label="Presets of this repo"], [data-presets-empty]')).not.toBeNull());
}

const rows = () => [...host.querySelectorAll<HTMLButtonElement>("button[data-preset]")];
/** A row's name: its own line of the button, whole, with its title; the marks come after the facts on the line under it. */
const rowName = (row: Element) => row.querySelector("span[title]")?.textContent;
const names = () => rows().map(rowName);
const chosen = () => host.querySelector<HTMLButtonElement>('button[data-preset][aria-current="true"]');
const editor = () => host.querySelector<HTMLElement>("[data-preset-editor]");
const row = (name: string) => rows().find((r) => rowName(r) === name)!;
const marksOf = (name: string) => [...row(name).querySelectorAll<HTMLElement>("[data-mark]")].map((m) => [m.dataset.mark, m.textContent]);
const press = (element: Element) => act(async () => void (element as HTMLElement).click());
const byLabel = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const newPresetButton = () => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "New preset" && !b.hasAttribute("data-preset"))!;
const markBox = (which: "default" | "subagent") => host.querySelector<HTMLElement>(`[data-preset-mark="${which}"] [role="checkbox"]`)!;

/** Types `text` into a field as React reads it, then leaves the field: what saves it. */
async function typeAndLeave(input: HTMLInputElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
}

const sectionTab = (value: string) => host.querySelector<HTMLButtonElement>(`[data-section-tab="${value}"]`);
/** Shows the section's Templates tab, as a click on it does. */
async function openTemplates() {
  await act(async () => void sectionTab("templates")!.click());
}

describe("the list", () => {
  it("shows the repo's presets in their order, the first chosen and edited, the marks as words", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta"), preset("c", "Gamma")], "a", "b");
    await show();
    expect(names()).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(chosen()?.dataset.preset).toBe("a");
    expect(editor()?.dataset.presetEditor).toBe("a");
    expect(marksOf("Alpha")).toEqual([["default", "Default"]]);
    expect(marksOf("Beta")).toEqual([["subagent", "Sub-agents"]]);
    expect(marksOf("Gamma")).toEqual([]);
  });

  it("shows one preset both marks, side by side", async () => {
    seed([preset("a", "Alpha")], "a", "a");
    await show();
    expect(marksOf("Alpha")).toEqual([
      ["default", "Default"],
      ["subagent", "Sub-agents"],
    ]);
  });

  it("says there are none yet, and has no editor", async () => {
    await show();
    expect(names()).toEqual([]);
    expect(host.textContent).toContain("No presets in this repo yet");
    expect(host.querySelector("[data-preset-editor]")).toBeNull();
    // What is missing, what a preset is, and the two ways to make one under it: no empty list beside a blank editor.
    const empty = host.querySelector<HTMLElement>("[data-presets-empty]")!;
    expect(empty.textContent).toContain("A preset sets up one kind of agent in advance");
    expect([...empty.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(["New preset", "Browse templates"]);
    expect(host.querySelector('ul[aria-label="Presets of this repo"]')).toBeNull();
    // "Browse templates" leads to the Templates tab.
    await press(empty.querySelector<HTMLElement>("[data-browse-templates]")!);
    expect(sectionTab("templates")!.getAttribute("aria-selected")).toBe("true");
    expect(host.querySelector("[data-template-gallery]")).not.toBeNull();
  });

  it("edits the preset picked", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")]);
    await show();
    await press(row("Beta"));
    expect(chosen()?.dataset.preset).toBe("b");
    expect(editor()?.dataset.presetEditor).toBe("b");
  });

  it("asks to open a project when none is", async () => {
    projectsStore.setState({ activeId: null });
    await act(async () => root.render(<AgentPresetsSection />));
    expect(host.textContent).toContain("Open a project to see its agent presets");
    expect(host.querySelector("ul")).toBeNull();
  });
});

describe("making and removing presets", () => {
  it('adds "New preset", then "New preset (2)", and chooses each', async () => {
    await show();
    await press(newPresetButton());
    await vi.waitFor(() => expect(names()).toEqual(["New preset"]));
    expect(chosen()?.dataset.preset).toBe(editor()?.dataset.presetEditor);
    const first = chosen()!.dataset.preset;

    await press(newPresetButton());
    await vi.waitFor(() => expect(names()).toEqual(["New preset", "New preset (2)"]));
    expect(rowName(chosen()!)).toBe("New preset (2)");
    expect(chosen()?.dataset.preset).not.toBe(first);
    expect(editor()?.dataset.presetEditor).toBe(chosen()?.dataset.preset);
    await vi.waitFor(() => expect(saved().presets.map((p) => p.name)).toEqual(["New preset", "New preset (2)"]));
  });

  it('duplicates the chosen preset under "Name (2)", right after it, never marked', async () => {
    seed([preset("a", "Alpha", { skills: ["lint"] }), preset("b", "Beta")], "a", "a");
    await show();
    await press(byLabel("Duplicate"));
    await vi.waitFor(() => expect(names()).toEqual(["Alpha", "Alpha (2)", "Beta"]));
    expect(rowName(chosen()!)).toBe("Alpha (2)");
    expect(marksOf("Alpha (2)")).toEqual([]);
    expect(marksOf("Alpha")).toHaveLength(2);
    await vi.waitFor(() => expect(saved().presets.map((p) => p.name)).toEqual(["Alpha", "Alpha (2)", "Beta"]));
    expect(saved().presets[1].skills).toEqual(["lint"]);
  });

  it("asks before it deletes, and a no changes nothing", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")], "a");
    await show();
    await press(byLabel("Delete"));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("Delete the preset Alpha?");
    // A preset that is the Default says what that costs.
    expect(dialog.textContent).toContain("New ones no longer start from Alpha");
    const writes = settings.get(KEY);
    await act(async () => answerConfirm(false));
    expect(names()).toEqual(["Alpha", "Beta"]);
    expect(settings.get(KEY)).toBe(writes);
    expect(agentPresetsStore.getState().list(PROJECT)).toHaveLength(2);
  });

  it("deletes on a yes, clears its Default mark from what is saved, and edits its neighbour", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta"), preset("c", "Gamma")], "a", "b");
    await show();
    await press(byLabel("Delete"));
    await act(async () => answerConfirm(true));
    await vi.waitFor(() => expect(names()).toEqual(["Beta", "Gamma"]));
    expect(document.querySelectorAll("[data-mark=default]")).toHaveLength(0);
    expect(chosen()?.dataset.preset).toBe("b");
    expect(agentPresetsStore.getState().byProject[PROJECT].defaultId).toBeNull();
    await vi.waitFor(() => expect(saved()).toMatchObject({ defaultId: null, subagentDefaultId: "b" }));
    expect(saved().presets.map((p) => p.id)).toEqual(["b", "c"]);
    // The terminals that still name it are told: it was deleted since the app started.
    expect(agentPresetsStore.getState().deleted).toEqual({ a: true });
  });

  it("falls back to the preset before when the last one goes", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")]);
    await show();
    await press(row("Beta"));
    await press(byLabel("Delete"));
    await act(async () => answerConfirm(true));
    await vi.waitFor(() => expect(names()).toEqual(["Alpha"]));
    expect(chosen()?.dataset.preset).toBe("a");
  });
});

describe("the marks", () => {
  it("leaves exactly one Default: switching it on for another preset takes it off the first", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta"), preset("c", "Gamma")], "a");
    await show();
    expect(markBox("default").getAttribute("aria-checked")).toBe("true");

    await press(row("Beta"));
    expect(markBox("default").getAttribute("aria-checked")).toBe("false");
    await press(markBox("default"));
    await vi.waitFor(() => expect(agentPresetsStore.getState().byProject[PROJECT].defaultId).toBe("b"));
    expect(host.querySelectorAll('ul [data-mark="default"]')).toHaveLength(1);
    expect(marksOf("Beta")).toEqual([["default", "Default"]]);
    expect(marksOf("Alpha")).toEqual([]);
    // The name has its line to itself (audit 3 F-49: beside two marks in a list this narrow it read "Frontend r…").
    const nameSpan = row("Beta").querySelector("[data-row-name]")!;
    expect(nameSpan.parentElement!.querySelector("[data-mark]")).toBeNull();
    expect(row("Beta").querySelector("[data-mark]")!.closest("span.flex")!.contains(nameSpan)).toBe(false);

    await press(row("Gamma"));
    await press(markBox("default"));
    await vi.waitFor(() => expect(agentPresetsStore.getState().byProject[PROJECT].defaultId).toBe("c"));
    expect(host.querySelectorAll('ul [data-mark="default"]')).toHaveLength(1);
    expect(marksOf("Gamma")).toEqual([["default", "Default"]]);
    await vi.waitFor(() => expect(saved().defaultId).toBe("c"));

    // Off again: none.
    await press(markBox("default"));
    await vi.waitFor(() => expect(agentPresetsStore.getState().byProject[PROJECT].defaultId).toBeNull());
    expect(host.querySelectorAll('ul [data-mark="default"]')).toHaveLength(0);
  });

  it("leaves exactly one Sub-agent default, apart from the Default", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta"), preset("c", "Gamma")], "a");
    await show();
    await press(row("Beta"));
    await press(markBox("subagent"));
    await vi.waitFor(() => expect(agentPresetsStore.getState().byProject[PROJECT].subagentDefaultId).toBe("b"));
    await press(row("Gamma"));
    await press(markBox("subagent"));
    await vi.waitFor(() => expect(agentPresetsStore.getState().byProject[PROJECT].subagentDefaultId).toBe("c"));
    expect(host.querySelectorAll('ul [data-mark="subagent"]')).toHaveLength(1);
    expect(marksOf("Gamma")).toEqual([["subagent", "Sub-agents"]]);
    // The Default is where it was.
    expect(agentPresetsStore.getState().byProject[PROJECT].defaultId).toBe("a");
    await vi.waitFor(() => expect(saved()).toMatchObject({ defaultId: "a", subagentDefaultId: "c" }));
  });
});

describe("the name", () => {
  it("refuses a name another preset has, says so in place, and keeps the stored name", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")]);
    await show();
    const input = host.querySelector<HTMLInputElement>("[data-preset-name] input")!;
    expect(input.value).toBe("Alpha");
    await typeAndLeave(input, "beta");
    await vi.waitFor(() => expect(host.querySelector("[data-preset-name]")?.textContent).toContain("Another preset is already named beta"));
    expect(host.querySelector("[data-preset-name] input")?.getAttribute("aria-invalid")).toBe("true");
    expect(agentPresetsStore.getState().get(PROJECT, "a")?.name).toBe("Alpha");
    expect(names()).toEqual(["Alpha", "Beta"]);
    expect(saved().presets[0].name).toBe("Alpha");
  });

  it("refuses a blank name the same way", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    await typeAndLeave(host.querySelector<HTMLInputElement>("[data-preset-name] input")!, "   ");
    await vi.waitFor(() => expect(host.querySelector("[data-preset-name]")?.textContent).toContain("A preset needs a name"));
    expect(names()).toEqual(["Alpha"]);
  });

  it("renames on a free name, saved, the list following", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")]);
    await show();
    await typeAndLeave(host.querySelector<HTMLInputElement>("[data-preset-name] input")!, "  Omega ");
    await vi.waitFor(() => expect(names()).toEqual(["Omega", "Beta"]));
    await vi.waitFor(() => expect(saved().presets[0].name).toBe("Omega"));
    expect(host.querySelector("[data-preset-name]")?.textContent).not.toContain("already named");
  });
});

describe("New from template", () => {
  const playwright: AgentPresetTemplate = {
    id: "playwright",
    description: () => "Drives a browser to check a page",
    preset: { name: "Playwright", mcpServers: ["playwright"], instructions: "Shoot each page" },
  };
  const npxMissing: PresetMissing[] = [{ kind: "mcpServer", name: "playwright", reason: "commandNotFound", detail: "npx" }];

  const dialog = () => document.querySelector<HTMLElement>("[data-template-dialog]");
  const dialogButton = (text: string) => [...dialog()!.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text)!;
  /** Picks a template in the Templates tab: its card's "Add…", which shows what it sets up before anything is added. */
  async function pick(id: string) {
    await openTemplates();
    await act(async () => void host.querySelector<HTMLElement>(`[data-template="${id}"] [data-template-add]`)!.click());
  }

  it("has no Templates tab while there are none: no tab that leads nowhere", async () => {
    seed([preset("a", "Alpha")]);
    // None given, whatever the registry holds.
    await show([]);
    expect([...host.querySelectorAll("[data-section-tab]")].map((tab) => tab.textContent)).toEqual(["Presets1"]);
    expect(sectionTab("templates")).toBeNull();
    expect(names()).toEqual(["Alpha"]);
  });

  it("shows its templates in a tab of their own, a card each: its name, its line, what it sets up, and whether the repo has it", async () => {
    seed([preset("a", "Alpha"), preset("b", "playwright")]);
    await show([playwright, { id: "plain", description: () => "Nothing set", preset: { name: "Plain" } }]);
    // The tab says how many there are, beside the repo's own presets.
    expect([...host.querySelectorAll("[data-section-tab]")].map((tab) => tab.textContent)).toEqual(["Presets2", "Templates2"]);
    await openTemplates();
    const card = host.querySelector<HTMLElement>('[data-template-gallery] [data-template="playwright"]')!;
    expect(card.textContent).toContain("Playwright");
    expect(card.textContent).toContain("Drives a browser to check a page");
    expect(card.textContent).toContain("Router · 1 MCP server");
    // A preset of that name is in the repo already, whatever the case: the card says so.
    expect(card.querySelector("[data-template-here]")?.textContent).toBe("In this repo");
    expect(host.querySelector('[data-template="plain"] [data-template-here]')).toBeNull();
    // No drop-down of templates is left beside "New preset".
    expect([...host.querySelectorAll("button")].some((b) => b.textContent?.includes("New from template"))).toBe(false);
  });

  it("opens a dialog on what it sets up and what this PC lacks of it, adding nothing yet", async () => {
    missingAnswer = npxMissing;
    seed([preset("a", "Alpha")]);
    await show([playwright]);
    const before = settings.get(KEY);
    await pick("playwright");
    expect(dialog()).not.toBeNull();
    expect(dialog()!.textContent).toContain("New preset from Playwright");
    expect(dialog()!.textContent).toContain("Drives a browser to check a page");
    expect(dialog()!.textContent).toContain("1 MCP server");
    expect(dialog()!.textContent).toContain("Instructions of its own");
    await vi.waitFor(() => expect(dialog()!.querySelector('[data-template-missing] [data-missing-item="playwright"]')).not.toBeNull());
    const missing = dialog()!.querySelector('[data-template-missing] [data-missing-item="playwright"]')!;
    expect(missing.textContent).toContain("Node.js");
    expect(dialog()!.querySelector("[data-template-missing]")?.textContent).toContain("1 missing here");
    // It was read in the repo's folder, for the template's own lists.
    const asked = missingAsked.find((a) => a.preset.mcpServers?.includes("playwright") && a.cwd === FOLDER);
    expect(asked).toBeDefined();
    // Nothing is made by looking.
    expect(agentPresetsStore.getState().list(PROJECT)).toHaveLength(1);
    expect(settings.get(KEY)).toBe(before);
    expect(sectionTab("presets")!.textContent).toBe("Presets1");
  });

  it("says everything is here when nothing is missing", async () => {
    await show([playwright]);
    await pick("playwright");
    await vi.waitFor(() => expect(dialog()!.querySelector("[data-template-missing]")?.textContent).toContain("Everything it names is here"));
    expect(dialog()!.querySelector("[data-missing-item]")).toBeNull();
  });

  it("adds nothing on Cancel", async () => {
    missingAnswer = npxMissing;
    seed([preset("a", "Alpha")]);
    await show([playwright]);
    const before = settings.get(KEY);
    await pick("playwright");
    await act(async () => void dialogButton("Cancel").click());
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(agentPresetsStore.getState().list(PROJECT).map((p) => p.name)).toEqual(["Alpha"]);
    expect(settings.get(KEY)).toBe(before);
  });

  it('adds it to the repo on "Add to this repo", as an ordinary preset, chosen', async () => {
    missingAnswer = npxMissing;
    seed([preset("a", "Alpha")]);
    await show([playwright]);
    await pick("playwright");
    await vi.waitFor(() => expect(dialog()!.querySelector("[data-missing-item]")).not.toBeNull());
    await act(async () => void dialogButton("Add to this repo").click());
    await vi.waitFor(() => expect(names()).toEqual(["Alpha", "Playwright"]));
    expect(rowName(chosen()!)).toBe("Playwright");
    expect(editor()?.dataset.presetEditor).toBe(chosen()?.dataset.preset);
    await vi.waitFor(() => expect(saved().presets.map((p) => p.name)).toEqual(["Alpha", "Playwright"]));
    expect(saved().presets[1]).toMatchObject({ agent: "claude", mcpServers: ["playwright"], instructions: "Shoot each page", skills: [] });
    await vi.waitFor(() => expect(dialog()).toBeNull());
  });

  it("gives the first preset, added from the empty state, the keyboard on its row: the button that asked has gone", async () => {
    await show([playwright]);
    await pick("playwright");
    await act(async () => void dialogButton("Add to this repo").click());
    await vi.waitFor(() => expect(names()).toEqual(["Playwright"]));
    await vi.waitFor(() => expect(dialog()).toBeNull());
    await vi.waitFor(() => expect(document.activeElement).toBe(chosen()));
  });

  it('adds it under "Name (2)" when its name is taken, whatever the case', async () => {
    seed([preset("a", "playwright")]);
    await show([playwright]);
    await pick("playwright");
    await act(async () => void dialogButton("Add to this repo").click());
    await vi.waitFor(() => expect(names()).toEqual(["playwright", "Playwright (2)"]));
    expect(rowName(chosen()!)).toBe("Playwright (2)");
    await vi.waitFor(() => expect(saved().presets.map((p) => p.name)).toEqual(["playwright", "Playwright (2)"]));
  });
});

describe("what the Presets pop-up asks for", () => {
  const playwright: AgentPresetTemplate = {
    id: "playwright",
    description: () => "Drives a browser to check a page",
    preset: { name: "Playwright", mcpServers: ["playwright"], instructions: "Shoot each page" },
  };
  const dialog = () => document.querySelector<HTMLElement>("[data-template-dialog]");
  const nameField = () => host.querySelector<HTMLInputElement>("[data-preset-name] input");
  const ask = (intent: NonNullable<ReturnType<typeof presetsIntentStore.getState>["intent"]>) => presetsIntentStore.setState({ intent });

  beforeEach(() => presetsIntentStore.setState({ intent: null }));
  afterEach(() => presetsIntentStore.setState({ intent: null }));

  it("chooses the preset it just made, its name field ready to type, and reads the note once", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")]);
    ask({ kind: "fresh", projectId: PROJECT, presetId: "b" });
    await show();
    expect(chosen()?.dataset.preset).toBe("b");
    expect(editor()?.dataset.presetEditor).toBe("b");
    await vi.waitFor(() => expect(document.activeElement).toBe(nameField()));
    expect(presetsIntentStore.getState().intent).toBeNull();
    // Shown again, the section starts where it always does: the first preset, no field taking the keyboard.
    await act(async () => root.render(null));
    await show();
    expect(chosen()?.dataset.preset).toBe("a");
    expect(document.activeElement).not.toBe(nameField());
  });

  it("opens the dialog of the template it picked, as if picked here, adding nothing until it is confirmed", async () => {
    seed([preset("a", "Alpha")]);
    ask({ kind: "template", projectId: PROJECT, templateId: "playwright" });
    await show([playwright]);
    expect(dialog()).not.toBeNull();
    expect(dialog()!.textContent).toContain("New preset from Playwright");
    expect(dialog()!.textContent).toContain("Drives a browser to check a page");
    expect(presetsIntentStore.getState().intent).toBeNull();
    expect(names()).toEqual(["Alpha"]);
    await press([...dialog()!.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Add to this repo")!);
    await vi.waitFor(() => expect(names()).toEqual(["Alpha", "Playwright"]));
    expect(dialog()).toBeNull();
  });

  it("takes a note that comes while it is on screen too", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")]);
    await show([playwright]);
    expect(chosen()?.dataset.preset).toBe("a");
    await act(async () => ask({ kind: "fresh", projectId: PROJECT, presetId: "b" }));
    expect(chosen()?.dataset.preset).toBe("b");
    await vi.waitFor(() => expect(document.activeElement).toBe(nameField()));
    await act(async () => ask({ kind: "template", projectId: PROJECT, templateId: "playwright" }));
    expect(dialog()).not.toBeNull();
    expect(presetsIntentStore.getState().intent).toBeNull();
  });

  it("drops a note for another project, and one for a template it does not have", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")]);
    ask({ kind: "fresh", projectId: "other", presetId: "b" });
    await show([playwright]);
    expect(chosen()?.dataset.preset).toBe("a");
    expect(presetsIntentStore.getState().intent).toBeNull();
    await act(async () => ask({ kind: "template", projectId: PROJECT, templateId: "gone" }));
    expect(dialog()).toBeNull();
    expect(presetsIntentStore.getState().intent).toBeNull();
  });
});

describe("a preset of another CLI", () => {
  const tabs = () => [...host.querySelectorAll<HTMLElement>("[data-preset-tab]")].map((tab) => tab.textContent);
  const label = (text: string) => [...host.querySelectorAll<HTMLLabelElement>("label")].find((l) => l.textContent === text);
  const control = (text: string) => {
    const l = label(text);
    return l ? host.querySelector<HTMLElement>(`[id="${l.htmlFor}"]`) : null;
  };
  const optionsOf = async (text: string) => {
    await act(async () => {
      control(text)!.focus();
      control(text)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    const options = [...document.body.querySelectorAll<HTMLElement>("[role='option']")].map((o) => o.textContent ?? "");
    await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    return options;
  };
  const pick = async (text: string, option: string) => {
    const scrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = () => undefined;
    try {
      await act(async () => {
        control(text)!.focus();
        control(text)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      });
      const found = [...document.body.querySelectorAll<HTMLElement>("[role='option']")].find((o) => o.textContent === option)!;
      await act(async () => {
        found.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType: "mouse", button: 0 }));
        found.click();
      });
    } finally {
      Element.prototype.scrollIntoView = scrollIntoView;
    }
  };
  const foldRows = () => [...host.querySelectorAll("[data-preset-not-on-part]")].map((row) => row.textContent);
  const openFold = () => press(host.querySelector("[data-preset-not-on] button")!);
  const stored = (id: string) => saved().presets.find((p) => p.id === id)!;

  it("offers every CLI that takes a part of one, and Claude's editor stays as it was", async () => {
    seed([preset("a", "Alpha", { model: "claude-opus-5-5", effort: "high" })]);
    await show();
    expect(await optionsOf("Agent")).toEqual(["Claude", "Codex", "Gemini", "Grok Build"]);
    expect(tabs()).toEqual(["General", "Skills", "Plugins", "MCP servers", "Subagents", "Instructions"]);
    expect(host.querySelector("[data-preset-not-on]")).toBeNull();
    await press(host.querySelector('[data-preset-tab="mcp"]')!);
    expect(host.querySelector("[data-carried-servers]")).not.toBeNull();
  });

  it("changes the CLI of a preset, clearing the model and the effort that were the old one's", async () => {
    seed([preset("a", "Alpha", { model: "claude-opus-5-5", effort: "high", permission: "edits", skills: ["pdf"], instructions: "Be brief." })]);
    await show();
    await pick("Agent", "Codex");
    await vi.waitFor(() => expect(stored("a")).toMatchObject({ agent: "codex", model: null, effort: null, permission: "edits", skills: ["pdf"], instructions: "Be brief." }));
    expect(tabs()).toEqual(["General", "Skills", "Plugins", "MCP servers", "Instructions"]);
  });

  it("gives a Codex preset its own models and the levels of the model chosen, Ultra among them only where its sub-agents are on", async () => {
    seed([preset("a", "Alpha", { agent: "codex" })]);
    await show();
    await vi.waitFor(() => expect(optionsOf("Model")).resolves.toEqual(["The router decides", "GPT-6-Sol"]));
    // No model chosen: the levels every model takes; none here, the one model has its own.
    await pick("Model", "GPT-6-Sol");
    await vi.waitFor(() => expect(stored("a").model).toBe("gpt-6-sol"));
    // Sub-agents open as terminals by default, which keeps Codex's own off: no Ultra.
    await vi.waitFor(() => expect(optionsOf("Effort")).resolves.toEqual(["The agent's own", "Low", "High"]));
    expect(host.textContent).toContain("No Ultra here");
  });

  it("lists what Codex finds in the folder under Skills and saves the ones switched on", async () => {
    seed([preset("a", "Alpha", { agent: "codex" })]);
    await show();
    await press(host.querySelector('[data-preset-tab="skills"]')!);
    await vi.waitFor(() => expect(host.textContent).toContain("imagegen"));
    expect(host.textContent).toContain("pdf");
    const toggle = host.querySelector<HTMLElement>('[role="switch"][aria-label*="imagegen"], [role="checkbox"][aria-label*="imagegen"]');
    expect(toggle).not.toBeNull();
    await press(toggle!);
    await vi.waitFor(() => expect(stored("a").skills).toEqual(["imagegen"]));
    // Claude's own files are not here: no subagents tab, no servers a preset carries.
    expect(tabs()).not.toContain("Subagents");
    await press(host.querySelector('[data-preset-tab="mcp"]')!);
    expect(host.querySelector("[data-carried-servers]")).toBeNull();
  });

  it("says what Gemini cannot take under Not on Gemini, and shows only the tabs it has", async () => {
    seed([preset("a", "Alpha", { agent: "gemini" })]);
    await show();
    expect(tabs()).toEqual(["General", "Instructions"]);
    expect(label("Effort")).toBeUndefined();
    expect(label("Permissions")).toBeDefined();
    expect(foldRows()).toEqual([]);
    await openFold();
    expect(foldRows()).toEqual([
      "Effort: set in Gemini's settings only",
      "Skills: Not yet on Gemini",
      "Plugins: Not yet on Gemini",
      "MCP servers: Not yet on Gemini",
      "Subagents: Gemini has none of its own",
      "Servers it carries: Gemini has none of its own",
    ]);
  });

  it("offers the sub-agent default to Claude's presets alone: spawn_agent hands no other CLI's to a sub-agent", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta", { agent: "codex" })]);
    await show();
    expect(host.querySelector('[data-preset-mark="subagent"]')).not.toBeNull();
    await press(row("Beta"));
    expect(host.querySelector('[data-preset-mark="default"]')).not.toBeNull();
    expect(host.querySelector('[data-preset-mark="subagent"]')).toBeNull();
  });

  it("says a model takes no choice of effort once, as the Effort row's control and not again as its hint", async () => {
    codexModels = [{ id: "gpt-6-mini", label: "GPT-6-Mini", efforts: [], defaultEffort: null }];
    seed([preset("a", "Alpha", { agent: "codex", model: "gpt-6-mini" })]);
    await show();
    await vi.waitFor(() => expect(host.querySelector("[data-effort-none]")).not.toBeNull());
    expect(host.textContent?.split("This model takes no choice of effort")).toHaveLength(2);
  });

  it("takes a typed model on a CLI that lists none, and refuses a name its CLI cannot take", async () => {
    seed([preset("a", "Alpha", { agent: "grok" })]);
    await show();
    const input = control("Model") as HTMLInputElement;
    expect(input.tagName).toBe("INPUT");
    await typeAndLeave(input, "grok-4");
    await vi.waitFor(() => expect(stored("a").model).toBe("grok-4"));
    await typeAndLeave(control("Model") as HTMLInputElement, "-bad name");
    expect(control("Model")!.getAttribute("aria-invalid")).toBe("true");
    expect(stored("a").model).toBe("grok-4");
    // Grok takes an effort; Skills, Plugins and MCP servers it does not.
    expect(label("Effort")).toBeDefined();
    expect(tabs()).toEqual(["General"]);
  });
});
