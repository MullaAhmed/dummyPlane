// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { agentsStore } from "@/agents/agentsStore";
import { answerConfirm } from "@/components/confirm";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import type { ExtensionItem } from "@/ipc/claudeExtensions";
import { modelLabel } from "@/mission/router";
import { projectsStore } from "@/store/projects";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import AgentPresetsSection from "./AgentPresetsSection";
import { installPresetPlugin } from "./installPlugin";
import { agentPresetsMessages } from "./messages";
import { launchPresetAt } from "./launchPreset";
import { presetsIntentStore } from "./presetsIntentStore";
import { propose, resetProposals } from "./proposals";
import { agentPresetsStore } from "./store";
import { AGENT_PRESET_TEMPLATES, type AgentPresetTemplate } from "./templates";
import { presetsKey, type AgentPreset, type PresetMissing, type ProjectPresets } from "./types";

vi.mock("@excalidraw/excalidraw", () => ({}));
// What a start does on the canvas is `launchPreset.ts`'s (PresetsPanel.test.tsx); here only that the button asks for it.
vi.mock("./launchPreset", async (importOriginal) => ({ ...(await importOriginal<typeof import("./launchPreset")>()), launchPresetAt: vi.fn(async () => "node1") }));
vi.mock("./installPlugin", async (importOriginal) => ({ ...(await importOriginal<typeof import("./installPlugin")>()), installPresetPlugin: vi.fn(async () => "node2") }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PROJECT = "proj1";
const KEY = presetsKey(PROJECT);
const FOLDER = "D:/repo";
const CANVAS: Workspace = { id: "w1", projectId: PROJECT, name: "Main", position: 0, pantheon: null, kind: "canvas", folder: null };
const NBSP = (text: string) => text.replace(/ /g, "\u00a0");

let host: HTMLDivElement;
let root: Root;
/** The database's settings, as the faked backend keeps them. */
let settings: Map<string, unknown>;
/** What `agent_preset_missing` answers, and what it was asked. */
let missingAnswer: PresetMissing[];
let missingAsked: { cwd: unknown; preset: { mcpServers?: string[] } }[];
/** What `claude_extensions` lists for the folder, whether it fails, and a gate it waits at while a test holds it. */
let extensions: { skills: ExtensionItem[]; plugins: ExtensionItem[]; mcp: ExtensionItem[]; agents: ExtensionItem[] };
let extensionsFail: boolean;
let extensionsGate: Promise<void> | null;
/** What `subagent_extras` (Codex's listing) and `agent_models` answer. */
let codexListing: { skills: unknown[]; mcpServers: unknown[]; plugins: unknown[] };
let codexModels: { id: string; label: string; efforts: string[]; defaultEffort: string | null }[];
/** What `list_agents` finds on this PC. */
let installedAgents: { id: string; available: boolean }[];
/** A gate `list_agents` waits at while a test holds it: the CLIs are not known yet. */
let agentsGate: Promise<void> | null;

const preset =(id: string, name: string, patch: Partial<AgentPreset> = {}): AgentPreset => ({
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

/** An item the folder lists. */
const item = (id: string, patch: Partial<ExtensionItem> = {}): ExtensionItem => ({ id, name: id, source: "user", enabled: true, ...patch });

/** Saves presets under the project's key, as an earlier run of the app did. */
const seed = (presets: AgentPreset[], defaultId: string | null = null, subagentDefaultId: string | null = null) =>
  settings.set(KEY, { presets, defaultId, subagentDefaultId } satisfies ProjectPresets);
const saved = () => settings.get(KEY) as ProjectPresets;

beforeEach(() => {
  settings = new Map();
  missingAnswer = [];
  missingAsked = [];
  extensions = { skills: [], plugins: [], mcp: [], agents: [] };
  extensionsFail = false;
  extensionsGate = null;
  codexListing = { skills: [{ name: "imagegen", on: true }, { name: "pdf", on: true }], mcpServers: [{ name: "dummyplane", on: true, locked: "own" }], plugins: [] };
  codexModels = [{ id: "gpt-6-sol", label: "GPT-6-Sol", efforts: ["low", "high", "ultra"], defaultEffort: "low" }];
  installedAgents = ["claude", "codex", "gemini", "grok"].map((id) => ({ id, available: true }));
  agentsGate = null;
  mockIPC(async (cmd, args) => {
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
        await extensionsGate;
        if (extensionsFail) throw new Error("the folder cannot be read");
        return extensions;
      case "subagent_extras":
        return codexListing;
      case "agent_models":
        return codexModels;
      case "agent_preset_missing":
        missingAsked.push({ cwd: a.cwd, preset: a.preset as { mcpServers?: string[] } });
        return missingAnswer;
      case "list_agents":
        await agentsGate;
        return installedAgents;
      case "list_shells":
        return [];
      default:
        return undefined;
    }
  });
  vi.mocked(launchPresetAt).mockClear();
  vi.mocked(installPresetPlugin).mockClear();
  projectsStore.setState({
    projects: [{ id: PROJECT, name: "Repo", path: FOLDER, position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }],
    activeId: PROJECT,
    view: "project",
  });
  workspacesStore.setState({ projectId: PROJECT, workspaces: [CANVAS], activeId: "w1" });
  agentsStore.setState({ agents: [], shells: [], loaded: false });
  agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
  presetsIntentStore.setState({ intent: null });
  resetProposals();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  answerConfirm(false);
  await act(async () => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  presetsIntentStore.setState({ intent: null });
  resetProposals();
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
  await vi.waitFor(() => expect(host.querySelector('ul[aria-label="Presets of this project"], [data-presets-empty]')).not.toBeNull());
}

const rows = () => [...host.querySelectorAll<HTMLButtonElement>("button[data-preset]")];
/** A row's name: its own line of the button, whole; the purpose, the facts and the marks come under it. */
const rowName = (row: Element) => row.querySelector("[data-row-name]")?.textContent;
const names = () => rows().map(rowName);
const chosen = () => host.querySelector<HTMLButtonElement>('button[data-preset][aria-current="true"]');
const editor = () => host.querySelector<HTMLElement>("[data-preset-editor]");
const row = (name: string) => rows().find((r) => rowName(r) === name)!;
const marksOf = (name: string) => [...row(name).querySelectorAll<HTMLElement>("[data-mark]")].map((m) => [m.dataset.mark, m.textContent]);
const purposeOf = (name: string) => row(name).querySelector("[data-row-purpose]")?.textContent ?? null;
const summaryOf = (name: string) => row(name).querySelector("[data-row-summary]")?.textContent ?? null;
const press = (element: Element) => act(async () => void (element as HTMLElement).click());
const byLabel = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const newPresetButton = () => host.querySelector<HTMLButtonElement>("button[data-new-preset]")!;
const nameField = () => host.querySelector<HTMLInputElement>('[data-preset-name] input[aria-label="Name"]');
const descriptionField = () => host.querySelector<HTMLInputElement>('[data-preset-description] input[aria-label="What it is for"]');
const instructionsField = () => host.querySelector<HTMLTextAreaElement>("[data-preset-instructions]");
const startButton = () => host.querySelector<HTMLButtonElement>("[data-start-preset]");

/** Types `text` into a field as React reads it (an input or a textarea). */
async function fill(field: HTMLInputElement | HTMLTextAreaElement, text: string) {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
  await act(async () => {
    setter.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
/** Types `text` into a field, then leaves the field: what saves it. */
async function typeAndLeave(field: HTMLInputElement | HTMLTextAreaElement, text: string) {
  await fill(field, text);
  await act(async () => {
    field.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
}
/** A key on an element, as the keyboard sends it (cancelable: a handler's preventDefault is seen). */
const key = (element: Element, name: string) => act(async () => void element.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));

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

  it("edits the preset picked", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")]);
    await show();
    await press(row("Beta"));
    expect(chosen()?.dataset.preset).toBe("b");
    expect(editor()?.dataset.presetEditor).toBe("b");
    expect(row("Alpha").getAttribute("aria-current")).toBe("false");
  });

  it("gives each row its name whole, then what it is for, then what it loads and its marks, in that order", async () => {
    seed([preset("a", "Alpha", { description: "Reviews a page", skills: ["lint"] })], "a");
    await show();
    const lines = [...row("Alpha").children].map((child) => child.matches("[data-row-name]") ? "name" : child.matches("[data-row-purpose]") ? "purpose" : "facts");
    expect(lines).toEqual(["name", "purpose", "facts"]);
    // The facts and the marks share the last line, the facts first.
    const last = row("Alpha").lastElementChild!;
    expect([...last.children].map((child) => (child.matches("[data-row-summary]") ? "summary" : "marks"))).toEqual(["summary", "marks"]);
    // The name has no mark beside it: it keeps its line to itself (audit 3 F-49).
    expect(row("Alpha").querySelector("[data-row-name]")!.querySelector("[data-mark]")).toBeNull();
  });

  describe("what a row says it is for", () => {
    it("is the preset's description", async () => {
      seed([preset("a", "Alpha", { description: "Reviews a page at three sizes", instructions: "You are a reviewer." })]);
      await show();
      expect(purposeOf("Alpha")).toBe("Reviews a page at three sizes");
    });

    it.each([
      ["a heading's #", "# Review the page\nThen report", "Review the page"],
      ["a list's -", "- Review the page", "Review the page"],
      ["a list's *", "* Review the page", "Review the page"],
      ["a numbered list's 1.", "1. Review the page", "Review the page"],
      ["blank lines before it", "\n\n   \n  You review the page.\nNext line", "You review the page."],
      ["plain words", "You review the page.", "You review the page."],
    ])("is, without a description, the first line of the instructions that says something: %s", async (_why, instructions, expected) => {
      seed([preset("a", "Alpha", { instructions })]);
      await show();
      expect(purposeOf("Alpha")).toBe(expected);
    });

    it("is not drawn when the preset has neither a description nor instructions", async () => {
      seed([preset("a", "Alpha", { instructions: "  \n\n" })]);
      await show();
      expect(row("Alpha").querySelector("[data-row-purpose]")).toBeNull();
    });

    it("follows the description as it is written, the instructions' line standing in again once it is cleared", async () => {
      seed([preset("a", "Alpha", { instructions: "- You review the page." })]);
      await show();
      expect(purposeOf("Alpha")).toBe("You review the page.");
      await typeAndLeave(descriptionField()!, "Looks at a page");
      await vi.waitFor(() => expect(purposeOf("Alpha")).toBe("Looks at a page"));
      await typeAndLeave(descriptionField()!, "");
      await vi.waitFor(() => expect(purposeOf("Alpha")).toBe("You review the page."));
    });
  });

  describe("what a row says it loads", () => {
    it("names the model when the preset names one, then each kind it loads, a fact never broken inside", async () => {
      seed([
        preset("a", "Alpha", {
          model: "claude-opus-5-6",
          skills: Array.from({ length: 11 }, (_, i) => `skill${i}`),
          plugins: ["a@m", "b@m", "c@m", "d@m"],
          mcpServers: ["one"],
          carriedMcpServers: [{ name: "two", command: "npx", args: [], env: {} }],
          subagents: ["helper"],
        }),
      ]);
      await show();
      const facts = [modelLabel("claude-opus-5-6"), "11 skills", "4 plugins", "2 MCP servers", "1 sub-agent"].map(NBSP).join(" · ");
      expect(summaryOf("Alpha")).toBe(facts);
      // The words of a fact are held by no-break spaces: a narrow row wraps between facts.
      expect(summaryOf("Alpha")).toContain("11\u00a0skills");
      expect(summaryOf("Alpha")).not.toMatch(/\d skills/);
    });

    it("says no model when none is named (the router decides) and leaves out the kinds it loads none of", async () => {
      seed([preset("a", "Alpha", { skills: ["lint"] }), preset("b", "Beta")]);
      await show();
      expect(summaryOf("Alpha")).toBe(NBSP("1 skill"));
      // A preset that names nothing has no facts line, and with no mark no line at all.
      expect(summaryOf("Beta")).toBeNull();
      expect(row("Beta").children).toHaveLength(1);
    });

    it("puts the marks on the facts' line, or on a line of their own when there are no facts", async () => {
      seed([preset("a", "Alpha", { skills: ["lint"] }), preset("b", "Beta")], "a", "b");
      await show();
      expect(summaryOf("Alpha")).toBe(NBSP("1 skill"));
      expect(row("Alpha").lastElementChild!.querySelector("[data-row-summary]")).not.toBeNull();
      expect(marksOf("Alpha")).toEqual([["default", "Default"]]);
      expect(summaryOf("Beta")).toBeNull();
      expect(marksOf("Beta")).toEqual([["subagent", "Sub-agents"]]);
    });
  });

  describe("the groups", () => {
    // The page is a section too, labelled by the preset's name: the list's own are the others.
    const headings = () => [...host.querySelectorAll("section[aria-label]:not([data-preset-editor])")].map((section) => section.getAttribute("aria-label"));
    const under = (heading: string) => [...host.querySelectorAll(`section[aria-label="${heading}"]:not([data-preset-editor]) button[data-preset]`)].map(rowName);

    it("has no heading while the repo's presets all run on one CLI", async () => {
      seed([preset("a", "Alpha"), preset("b", "Beta", { agent: "claude" })]);
      await show();
      expect(headings()).toEqual([]);
      expect(host.querySelectorAll('ul[aria-label="Presets of this project"]')).toHaveLength(1);
    });

    it("groups the presets under the CLI they run on when the repo mixes them, the CLIs in their own order and each group in the repo's", async () => {
      seed([preset("g", "Gem", { agent: "gemini" }), preset("a", "Alpha"), preset("c", "Cod", { agent: "codex" }), preset("b", "Beta")]);
      await show();
      expect(headings()).toEqual(["Claude", "Codex", "Gemini"]);
      expect(under("Claude")).toEqual(["Alpha", "Beta"]);
      expect(under("Codex")).toEqual(["Cod"]);
      expect(under("Gemini")).toEqual(["Gem"]);
      // The first preset of the repo is the one on the page, whichever group it stands in.
      expect(chosen()?.dataset.preset).toBe("g");
      expect(editor()?.dataset.presetEditor).toBe("g");
    });

    it("picks a preset of another group as it does any other", async () => {
      seed([preset("a", "Alpha"), preset("c", "Cod", { agent: "codex" })]);
      await show();
      await press(row("Cod"));
      expect(editor()?.dataset.presetEditor).toBe("c");
      expect(host.querySelector('[data-preset-agent="codex"]')).not.toBeNull();
    });
  });

  it("says there are none yet, and has no editor, no pickers and no list: what a preset is, and the two ways to make one", async () => {
    await show();
    expect(names()).toEqual([]);
    expect(host.textContent).toContain("No presets in this project yet");
    expect(host.querySelector("[data-preset-editor]")).toBeNull();
    const empty = host.querySelector<HTMLElement>("[data-presets-empty]")!;
    expect(empty.textContent).toContain("A preset sets up one kind of agent in advance");
    expect([...empty.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(["New blank preset", "Browse templates"]);
    expect(host.querySelector('ul[aria-label="Presets of this project"]')).toBeNull();
    expect(host.querySelector("[data-default-pickers]")).toBeNull();
    expect(host.querySelector("[data-new-preset]")).toBeNull();
  });

  it("asks to open a project when none is", async () => {
    projectsStore.setState({ activeId: null });
    await act(async () => root.render(<AgentPresetsSection />));
    expect(host.textContent).toContain("Open a project to see its agent presets");
    expect(host.querySelector("ul")).toBeNull();
  });

  it("says it could not read the presets, and tries again", async () => {
    const real = agentPresetsStore.getState().load;
    const load = vi.fn(async () => void agentPresetsStore.setState({ status: { [PROJECT]: "error" } }));
    agentPresetsStore.setState({ load } as never);
    try {
      await act(async () => root.render(<AgentPresetsSection />));
      await vi.waitFor(() => expect(host.textContent).toContain("Could not read the presets"));
      expect(host.textContent).toContain("Try again. Nothing was changed");
      const before = load.mock.calls.length;
      await press([...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Try again")!);
      await vi.waitFor(() => expect(load.mock.calls.length).toBeGreaterThan(before));
    } finally {
      agentPresetsStore.setState({ load: real } as never);
    }
  });
});

describe("the defaults bar", () => {
  const picker = (which: "default" | "subagent") => host.querySelector<HTMLElement>(`[data-default-picker="${which}"]`);
  const label = (text: string) => [...host.querySelectorAll<HTMLLabelElement>("label")].find((l) => l.textContent === text);
  const control = (text: string) => {
    const l = label(text);
    return l ? host.querySelector<HTMLElement>(`[id="${l.htmlFor}"]`) : null;
  };
  const open = async (text: string) => {
    await act(async () => {
      control(text)!.focus();
      control(text)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    return [...document.body.querySelectorAll<HTMLElement>("[role='option']")];
  };
  const close = () => act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  const pickOption = async (text: string, option: string) => {
    const scrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = () => undefined;
    try {
      const found = (await open(text)).find((o) => o.textContent === option)!;
      await act(async () => {
        found.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType: "mouse", button: 0 }));
        found.click();
      });
    } finally {
      Element.prototype.scrollIntoView = scrollIntoView;
    }
  };

  it("stands over the list in plain words, one picker for each of the repo's two defaults", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")], "a", "b");
    await show();
    const bar = host.querySelector<HTMLElement>("[data-default-pickers]")!;
    expect(bar.getAttribute("role")).toBe("group");
    expect(bar.getAttribute("aria-label")).toBe("Defaults of this project");
    expect(picker("default")!.textContent).toContain("New agents start from");
    expect(picker("subagent")!.textContent).toContain("Sub-agents with no preset start from");
    // The bar stands before the list, over the list and the page both.
    expect(bar.compareDocumentPosition(host.querySelector("[data-new-preset]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bar.contains(row("Alpha"))).toBe(false);
    expect(control("New agents start from")!.textContent).toBe("Alpha");
    expect(control("Sub-agents with no preset start from")!.textContent).toBe("Beta");
  });

  it("offers each picker a No preset row first, then the repo's presets", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")]);
    await show();
    expect(control("New agents start from")!.textContent).toBe("No preset");
    expect((await open("New agents start from")).map((o) => o.textContent)).toEqual(["No preset", "Alpha", "Beta"]);
    await close();
    expect((await open("Sub-agents with no preset start from")).map((o) => o.textContent)).toEqual(["No preset", "Alpha", "Beta"]);
    await close();
  });

  it("sets a default from the bar: the list's mark follows and it is saved", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")]);
    await show();
    await pickOption("New agents start from", "Beta");
    await vi.waitFor(() => expect(saved().defaultId).toBe("b"));
    expect(marksOf("Beta")).toEqual([["default", "Default"]]);
    await pickOption("Sub-agents with no preset start from", "Alpha");
    await vi.waitFor(() => expect(saved().subagentDefaultId).toBe("a"));
    expect(marksOf("Alpha")).toEqual([["subagent", "Sub-agents"]]);
    // No preset clears it.
    await pickOption("New agents start from", "No preset");
    await vi.waitFor(() => expect(saved().defaultId).toBeNull());
    expect(marksOf("Beta")).toEqual([]);
  });

  it("is not there while the repo has no preset", async () => {
    await show();
    expect(host.querySelector("[data-default-pickers]")).toBeNull();
  });
});

describe("making and removing presets", () => {
  const dialog = () => document.querySelector<HTMLElement>("[data-new-preset-dialog]");

  it("opens the New preset dialog on its blank preset from New preset…, and adds nothing by opening it", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    expect(newPresetButton().textContent?.trim()).toBe("New preset…");
    const before = settings.get(KEY);
    await press(newPresetButton());
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    expect(dialog()!.querySelector('[data-template-preview="blank"]')).not.toBeNull();
    expect(dialog()!.querySelector<HTMLElement>('[data-template="blank"]')!.getAttribute("aria-selected")).toBe("true");
    expect(names()).toEqual(["Alpha"]);
    expect(settings.get(KEY)).toBe(before);
  });

  it('adds "New preset", then "New preset (2)", and chooses each', async () => {
    seed([preset("a", "Alpha")]);
    await show();
    for (const [at, name] of [[1, "New preset"], [2, "New preset (2)"]] as const) {
      await press(newPresetButton());
      await vi.waitFor(() => expect(dialog()).not.toBeNull());
      await press(dialog()!.querySelector("[data-template-add]")!);
      await vi.waitFor(() => expect(names()).toHaveLength(at + 1));
      expect(rowName(chosen()!)).toBe(name);
      expect(editor()?.dataset.presetEditor).toBe(chosen()?.dataset.preset);
    }
    expect(names()).toEqual(["Alpha", "New preset", "New preset (2)"]);
    await vi.waitFor(() => expect(saved().presets.map((p) => p.name)).toEqual(["Alpha", "New preset", "New preset (2)"]));
  });

  it("gives the name of the preset it just made the keyboard, its text selected, once", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    await press(newPresetButton());
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    await press(dialog()!.querySelector("[data-template-add]")!);
    await vi.waitFor(() => expect(document.activeElement).toBe(nameField()));
    const field = nameField()!;
    expect(field.value).toBe("New preset");
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, "New preset".length]);
    // Left, it is an ordinary field again: the keyboard comes back to it by hand only.
    await act(async () => field.blur());
    await press(row("Alpha"));
    await press(row("New preset"));
    expect(document.activeElement).not.toBe(nameField());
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
    const confirmation = document.querySelector('[role="dialog"]')!;
    expect(confirmation.textContent).toContain("Delete the preset Alpha?");
    // A preset that is the Default says what that costs.
    expect(confirmation.textContent).toContain("New ones no longer start from Alpha");
    const writes = settings.get(KEY);
    await act(async () => answerConfirm(false));
    expect(names()).toEqual(["Alpha", "Beta"]);
    expect(settings.get(KEY)).toBe(writes);
    expect(agentPresetsStore.getState().list(PROJECT)).toHaveLength(2);
  });

  it("asks without the Default's cost for a preset that is none", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")], "a");
    await show();
    await press(row("Beta"));
    await press(byLabel("Delete"));
    const confirmation = document.querySelector('[role="dialog"]')!;
    expect(confirmation.textContent).toContain("Delete the preset Beta?");
    expect(confirmation.textContent).toContain("Running agents keep going and start without it next time");
    expect(confirmation.textContent).not.toContain("no longer start from");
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

  it("goes back to the empty state when the only preset goes", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    await press(byLabel("Delete"));
    await act(async () => answerConfirm(true));
    await vi.waitFor(() => expect(host.querySelector("[data-presets-empty]")).not.toBeNull());
    expect(host.querySelector("[data-preset-editor]")).toBeNull();
  });
});

describe("undoing a delete, and the first preset", () => {
  it("brings a deleted preset back in its place and its defaults with it", async () => {
    const said = vi.spyOn(toast, "success");
    seed([preset("a", "Alpha"), preset("b", "Beta", { instructions: "Read first" }), preset("c", "Gamma")], "b", "b");
    await show();
    await press(row("Beta"));
    await press(byLabel("Delete"));
    await act(async () => answerConfirm(true));
    await vi.waitFor(() => expect(names()).toEqual(["Alpha", "Gamma"]));
    expect(said).toHaveBeenLastCalledWith("Preset Beta deleted", expect.anything());
    const { action } = said.mock.lastCall![1] as unknown as { action: { onClick: () => void } };
    await act(async () => action.onClick());
    await vi.waitFor(() => expect(names()).toEqual(["Alpha", "Beta", "Gamma"]));
    expect(saved()).toMatchObject({ defaultId: "b", subagentDefaultId: "b" });
    expect(saved().presets[1].instructions).toBe("Read first");
    expect(agentPresetsStore.getState().deleted).toEqual({});
    said.mockRestore();
  });

  it("gives the keyboard to the first preset's name, as to the next one's", async () => {
    await show();
    await press(host.querySelector("[data-empty-blank]")!);
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"] [data-template-add]')).not.toBeNull());
    await press(document.querySelector('[role="dialog"] [data-template-add]')!);
    await vi.waitFor(() => expect(document.activeElement).toBe(nameField()));
  });
});

describe("the marks", () => {
  it("says which preset is the Default and which the sub-agents' by a tag, in the list and under the head, and sets neither in the editor", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta"), preset("c", "Gamma")], "a", "b");
    await show();
    expect(marksOf("Alpha")).toEqual([["default", "Default"]]);
    expect(marksOf("Beta")).toEqual([["subagent", "Sub-agents"]]);
    // The editor says it under its head, and holds no box for it: the bar over the section is the one place.
    expect([...editor()!.querySelectorAll("header [data-mark]")].map((mark) => mark.textContent)).toEqual(["Default"]);
    expect(host.querySelector("[data-preset-mark]")).toBeNull();
    expect(editor()!.querySelector('[role="switch"]')).toBeNull();
    expect(editor()!.textContent).not.toContain("Default for new terminals");
    expect(host.querySelector("[data-default-pickers]")).not.toBeNull();
    // The name has its line to itself (audit 3 F-49: beside two marks in a list this narrow it read "Frontend r…").
    const nameSpan = row("Alpha").querySelector("[data-row-name]")!;
    expect(nameSpan.parentElement!.querySelector("[data-mark]")).not.toBeNull();
    expect(nameSpan.querySelector("[data-mark]")).toBeNull();
    expect(row("Alpha").querySelector("[data-mark]")!.closest("span.flex")!.contains(nameSpan)).toBe(false);
  });

  it("leaves the head without a mark line when the preset has none and misses nothing", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    expect(editor()!.querySelector("header [data-mark]")).toBeNull();
    expect(editor()!.querySelector("[data-missing-count]")).toBeNull();
  });

  it("follows the repo's defaults as they move: each mark on one preset at most", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta"), preset("c", "Gamma")], "a");
    await show();
    await act(async () => void (await agentPresetsStore.getState().setDefault(PROJECT, "c")));
    expect(host.querySelectorAll('ul [data-mark="default"]')).toHaveLength(1);
    expect(marksOf("Gamma")).toEqual([["default", "Default"]]);
    expect(marksOf("Alpha")).toEqual([]);
    await act(async () => void (await agentPresetsStore.getState().setSubagentDefault(PROJECT, "b")));
    expect(marksOf("Beta")).toEqual([["subagent", "Sub-agents"]]);
    // The Default is where it was; none again clears it.
    expect(agentPresetsStore.getState().byProject[PROJECT].defaultId).toBe("c");
    await act(async () => void (await agentPresetsStore.getState().setDefault(PROJECT, null)));
    expect(host.querySelectorAll('ul [data-mark="default"]')).toHaveLength(0);
  });
});

describe("the page", () => {
  it("is one page, no tabs, its parts in order: head, kit, launch, instructions, with its foot under the scroller", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    expect(host.querySelector("[role=tab], [role=tablist], [data-preset-tab], [data-section-tab]")).toBeNull();
    const scroller = editor()!.querySelector<HTMLElement>("[data-preset-scroll]")!;
    expect(scroller.querySelector("header")).not.toBeNull();
    const parts = ["header", "[data-preset-kit]", "[data-preset-instructions]"].map((selector) => scroller.querySelector(selector)!);
    parts.reduce((before, next) => {
      expect(before.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      return next;
    });
    // The launch fields stand between the kit and the instructions.
    const launch = [...scroller.querySelectorAll("h4")].find((h) => h.textContent === "Start")!;
    expect(parts[1].compareDocumentPosition(launch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(launch.compareDocumentPosition(parts[2]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The foot stays in sight: beside the scroller, not inside it.
    expect(scroller.contains(editor()!.querySelector("[data-preset-footer]"))).toBe(false);
  });

  it("is labelled by the preset's name", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    expect(editor()!.getAttribute("aria-label")).toBe("Alpha");
  });
});

describe("the name", () => {
  it("is the page's title field, said as the preset's name", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    expect(nameField()!.value).toBe("Alpha");
    expect(nameField()!.getAttribute("aria-describedby")).toBeTruthy();
    expect(host.querySelector(`[id="${nameField()!.getAttribute("aria-describedby")}"]`)?.textContent).toBe("Sub-agents can ask for it by this name");
  });

  it("refuses a name another preset has, says so in place as an alert, and keeps the stored name", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")]);
    await show();
    expect(nameField()!.value).toBe("Alpha");
    await typeAndLeave(nameField()!, "beta");
    await vi.waitFor(() => expect(host.querySelector('[data-preset-name] [role="alert"]')?.textContent).toBe("Another preset is already named beta"));
    expect(nameField()!.getAttribute("aria-invalid")).toBe("true");
    expect(agentPresetsStore.getState().get(PROJECT, "a")?.name).toBe("Alpha");
    expect(names()).toEqual(["Alpha", "Beta"]);
    expect(saved().presets[0].name).toBe("Alpha");
  });

  it("refuses a blank name the same way", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    await typeAndLeave(nameField()!, "   ");
    await vi.waitFor(() => expect(host.querySelector('[data-preset-name] [role="alert"]')?.textContent).toBe("A preset needs a name"));
    expect(names()).toEqual(["Alpha"]);
    expect(saved().presets[0].name).toBe("Alpha");
  });

  it("renames on a free name, saved, the list following", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")]);
    await show();
    await typeAndLeave(nameField()!, "  Omega ");
    await vi.waitFor(() => expect(names()).toEqual(["Omega", "Beta"]));
    await vi.waitFor(() => expect(saved().presets[0].name).toBe("Omega"));
    expect(host.querySelector("[data-preset-name]")?.textContent).not.toContain("already named");
    expect(host.querySelector('[data-preset-name] [role="alert"]')).toBeNull();
  });

  it("saves on Enter, as it does on leaving the field", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    await act(async () => nameField()!.focus());
    await fill(nameField()!, "Omega");
    await key(nameField()!, "Enter");
    await vi.waitFor(() => expect(saved().presets[0].name).toBe("Omega"));
    expect(names()).toEqual(["Omega"]);
  });

  it("goes back to the stored name on Escape, saving nothing, and takes its error away", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")]);
    await show();
    // A refused name leaves its error in place...
    await typeAndLeave(nameField()!, "Beta");
    await vi.waitFor(() => expect(host.querySelector('[data-preset-name] [role="alert"]')).not.toBeNull());
    // ...Escape puts the stored name back and clears it.
    const writes = settings.get(KEY);
    await act(async () => nameField()!.focus());
    await fill(nameField()!, "Zed");
    await key(nameField()!, "Escape");
    expect(nameField()!.value).toBe("Alpha");
    await vi.waitFor(() => expect(host.querySelector('[data-preset-name] [role="alert"]')).toBeNull());
    expect(settings.get(KEY)).toBe(writes);
    expect(names()).toEqual(["Alpha", "Beta"]);
  });

  it("shows the stored name again when another change renames the preset (a duplicate's neighbour, an undo)", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    await act(async () => void (await agentPresetsStore.getState().update(PROJECT, "a", { name: "Alpha 2" })));
    await vi.waitFor(() => expect(nameField()!.value).toBe("Alpha 2"));
  });
});

describe("what it is for", () => {
  it("shows the line the list shows when the preset has none of its own, says where it comes from, and stores nothing", async () => {
    const derived = () => host.querySelector("[data-description-derived]");
    seed([preset("p", "Alpha", { instructions: "# Reviews a page\n- Change nothing." })]);
    await show();
    expect(host.querySelector('[data-preset="p"] [data-row-purpose]')!.textContent).toBe("Reviews a page");
    expect(descriptionField()!.value).toBe("");
    expect(descriptionField()!.placeholder).toBe("Reviews a page");
    expect(derived()!.textContent).toBe("From the first line of its instructions, until you write one");
    expect(descriptionField()!.getAttribute("aria-describedby")).toBe(derived()!.id);
    // Left as it is, nothing is written; one of its own takes its place, in both.
    await act(async () => descriptionField()!.focus());
    await act(async () => descriptionField()!.blur());
    expect(agentPresetsStore.getState().get(PROJECT, "p")?.description).toBeUndefined();
    await typeAndLeave(descriptionField()!, "For release pages");
    await vi.waitFor(() => expect(saved().presets[0].description).toBe("For release pages"));
    expect(derived()).toBeNull();
    expect(host.querySelector('[data-preset="p"] [data-row-purpose]')!.textContent).toBe("For release pages");
  });

  it("is a field of its own under the name, empty with a hint of what to write", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    expect(descriptionField()!.value).toBe("");
    expect(descriptionField()!.placeholder).toBe("What this agent is for, and when to start one");
    expect(nameField()!.compareDocumentPosition(descriptionField()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows the description the preset has", async () => {
    seed([preset("a", "Alpha", { description: "Reviews a page" })]);
    await show();
    expect(descriptionField()!.value).toBe("Reviews a page");
  });

  it("saves on leaving the field, whitespace collapsed to single spaces, and the row follows", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    await typeAndLeave(descriptionField()!, "   Reviews    a\t page \n at   three sizes  ");
    await vi.waitFor(() => expect(saved().presets[0].description).toBe("Reviews a page at three sizes"));
    expect(purposeOf("Alpha")).toBe("Reviews a page at three sizes");
  });

  it("saves on Enter too", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    await act(async () => descriptionField()!.focus());
    await fill(descriptionField()!, "Reviews a page");
    await key(descriptionField()!, "Enter");
    await vi.waitFor(() => expect(saved().presets[0].description).toBe("Reviews a page"));
  });

  it("goes back to what is stored on Escape, saving nothing", async () => {
    seed([preset("a", "Alpha", { description: "Reviews a page" })]);
    await show();
    const writes = settings.get(KEY);
    await act(async () => descriptionField()!.focus());
    await fill(descriptionField()!, "Something else");
    await key(descriptionField()!, "Escape");
    expect(descriptionField()!.value).toBe("Reviews a page");
    expect(settings.get(KEY)).toBe(writes);
    expect(saved().presets[0].description).toBe("Reviews a page");
  });

  it("holds 200 characters at most", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    expect(descriptionField()!.maxLength).toBe(200);
  });

  it("saves nothing when it was left as it was", async () => {
    seed([preset("a", "Alpha", { description: "Reviews a page" })]);
    await show();
    const writes = settings.get(KEY);
    await typeAndLeave(descriptionField()!, "  Reviews   a page ");
    expect(settings.get(KEY)).toBe(writes);
  });

  it("clears the description when it is emptied", async () => {
    seed([preset("a", "Alpha", { description: "Reviews a page" })]);
    await show();
    await typeAndLeave(descriptionField()!, "   ");
    await vi.waitFor(() => expect(saved().presets[0].description ?? "").toBe(""));
    expect(purposeOf("Alpha")).toBeNull();
  });
});

describe("the head's actions", () => {
  /** What a greyed control says: its hint opens when the pointer rests on its wrapper. */
  async function hintOf(button: HTMLElement) {
    await act(async () => button.parentElement!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" })));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 450)));
    return document.querySelector('[role="tooltip"]')?.textContent ?? "";
  }

  it("starts an agent from the preset: the button is named by it and asks for a launch of its id", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")]);
    await show();
    expect(startButton()!.getAttribute("aria-label")).toBe("Start an agent from Alpha");
    expect(startButton()!.textContent?.trim()).toBe("Start an agent");
    expect(startButton()!.disabled).toBe(false);
    await press(startButton()!);
    expect(launchPresetAt).toHaveBeenCalledTimes(1);
    expect(launchPresetAt).toHaveBeenCalledWith("a");
    await press(row("Beta"));
    expect(startButton()!.getAttribute("aria-label")).toBe("Start an agent from Beta");
    await press(startButton()!);
    expect(launchPresetAt).toHaveBeenLastCalledWith("b");
  });

  it("stands first among the head's actions, before Duplicate and Delete", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    const order = [startButton()!, byLabel("Duplicate"), byLabel("Delete")];
    order.reduce((before, next) => {
      expect(before.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      return next;
    });
  });

  it("is greyed with its hint when the project has no canvas, and asks for nothing", async () => {
    workspacesStore.setState({ workspaces: [], activeId: null });
    seed([preset("a", "Alpha")]);
    await show();
    expect(startButton()!.disabled).toBe(true);
    await press(startButton()!);
    expect(launchPresetAt).not.toHaveBeenCalled();
    expect(await hintOf(startButton()!)).toBe("Open a canvas to start an agent from a preset");
  });

  it("is greyed with its hint when the preset's CLI is not on this PC", async () => {
    installedAgents = [{ id: "claude", available: false }];
    seed([preset("a", "Alpha")]);
    await show();
    await vi.waitFor(() => expect(startButton()!.disabled).toBe(true));
    expect(await hintOf(startButton()!)).toBe("Claude not installed");
    expect(launchPresetAt).not.toHaveBeenCalled();
  });

  it("says, on the enabled button, where the agent starts", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    expect(await hintOf(startButton()!)).toBe("Starts on your last canvas");
  });

  it("is enabled before the CLIs are known: nothing is greyed on a guess, and it greys once they say it is not there", async () => {
    let release!: () => void;
    agentsGate = new Promise<void>((resolve) => (release = resolve));
    installedAgents = [{ id: "claude", available: false }];
    seed([preset("a", "Alpha")]);
    await show();
    expect(agentsStore.getState().loaded).toBe(false);
    expect(startButton()!.disabled).toBe(false);
    await act(async () => release());
    await vi.waitFor(() => expect(startButton()!.disabled).toBe(true));
  });

  it("starts a preset of another CLI on that CLI: it is greyed by its own CLI, not Claude's", async () => {
    installedAgents = [{ id: "claude", available: true }, { id: "codex", available: false }];
    seed([preset("a", "Alpha"), preset("c", "Cod", { agent: "codex" })]);
    await show();
    await vi.waitFor(() => expect(agentsStore.getState().loaded).toBe(true));
    expect(startButton()!.disabled).toBe(false);
    await press(row("Cod"));
    await vi.waitFor(() => expect(startButton()!.disabled).toBe(true));
    expect(startButton()!.getAttribute("aria-label")).toBe("Start an agent from Cod");
    expect(await hintOf(startButton()!)).toBe("Codex not installed");
  });

  it("names Duplicate and Delete for a screen reader", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    expect(byLabel("Duplicate")).not.toBeNull();
    expect(byLabel("Delete")).not.toBeNull();
  });

  it("says how many of what it names a launch would go without, under the head, only while there are any", async () => {
    seed([preset("a", "Alpha", { skills: ["lint", "ghost"] }), preset("b", "Beta")]);
    extensions = { skills: [item("lint")], plugins: [], mcp: [], agents: [] };
    missingAnswer = [{ kind: "skill", name: "ghost", reason: "notInstalled" }];
    await show();
    await vi.waitFor(() => expect(editor()!.querySelector("[data-missing-count]")?.textContent).toBe("1 missing"));
    // A preset that misses nothing says nothing of it.
    missingAnswer = [];
    await press(row("Beta"));
    await vi.waitFor(() => expect(missingAsked.some((asked) => asked.preset.mcpServers !== undefined)).toBe(true));
    expect(editor()!.querySelector("[data-missing-count]")).toBeNull();
  });
});

describe("the kit", () => {
  const kit = (kind: string) => host.querySelector<HTMLElement>(`[data-kit="${kind}"]`);
  const chips = (kind: string) => [...kit(kind)!.querySelectorAll<HTMLElement>("[data-kit-item]")].map((chip) => chip.dataset.kitItem);
  const missingRows = (kind: string) => [...kit(kind)!.querySelectorAll<HTMLElement>("[data-preset-missing-item]")].map((r) => r.dataset.presetMissingItem);
  const edit = (kind: string) => host.querySelector<HTMLButtonElement>(`[data-kit-edit="${kind}"]`)!;
  const picker = (kind: string) => host.querySelector<HTMLElement>(`[data-kit-picker="${kind}"]`);
  const pickerNames = (kind: string) => [...picker(kind)!.querySelectorAll<HTMLElement>("li[data-extension]")].map((li) => li.dataset.extension);
  const box = (kind: string, name: string) => picker(kind)!.querySelector<HTMLElement>(`li[data-extension="${name}"] [role="switch"]`)!;
  const isOn = (kind: string, name: string) => box(kind, name).getAttribute("aria-checked") === "true";
  const openPicker = async (kind: string) => {
    await press(edit(kind));
    await vi.waitFor(() => expect(picker(kind)).not.toBeNull());
    await vi.waitFor(() => expect(picker(kind)!.querySelector("li[data-extension]")).not.toBeNull());
  };
  const lists = (names: string[], kind: keyof typeof extensions = "skills") => void (extensions[kind] = names.map((name) => item(name)));

  describe("its blocks", () => {
    it("has one block for each kind Claude takes, in order: skills, plugins, MCP servers, subagents", async () => {
      seed([preset("a", "Alpha")]);
      await show();
      const blocks = [...host.querySelectorAll<HTMLElement>("[data-preset-kit] [data-kit]")].map((block) => block.dataset.kit);
      expect(blocks).toEqual(["skills", "plugins", "mcp", "agents"]);
      expect([...host.querySelectorAll("[data-preset-kit] h5")].map((h) => h.textContent).slice(0, 3)).toEqual(["Skills", "Plugins", "MCP servers"]);
      expect(host.querySelector("[data-preset-kit] h4")?.textContent).toBe("What it loads");
    });

    it("has one for each kind Codex takes, and none of Claude's own files: no subagents, no carried servers", async () => {
      seed([preset("a", "Alpha", { agent: "codex" })]);
      await show();
      expect([...host.querySelectorAll<HTMLElement>("[data-preset-kit] [data-kit]")].map((block) => block.dataset.kit)).toEqual(["skills", "plugins", "mcp"]);
      expect(kit("agents")).toBeNull();
      expect(host.querySelector("[data-carried-servers]")).toBeNull();
    });

    it.each(["gemini", "grok"] as const)("has none for %s, which takes none of the three lists", async (agent) => {
      seed([preset("a", "Alpha", { agent })]);
      await show();
      expect(host.querySelector("[data-preset-kit]")).toBeNull();
    });

    it("counts what each kind holds, the servers a preset carries among the MCP servers", async () => {
      seed([
        preset("a", "Alpha", {
          skills: ["lint", "pdf"],
          mcpServers: ["one"],
          carriedMcpServers: [{ name: "two", command: "npx", args: [], env: {} }],
        }),
      ]);
      await show();
      const count = (kind: string) => kit(kind)!.querySelector("[data-kit-count]")?.textContent ?? null;
      expect(count("skills")).toBe("2");
      // A kind that holds nothing shows no count: its "None" says so on its line.
      expect(count("plugins")).toBeNull();
      expect(count("mcp")).toBe("2");
      expect(count("agents")).toBeNull();
    });
  });

  describe("what it shows", () => {
    it("shows the names the preset holds that the folder has, as chips, and nothing the folder has more of", async () => {
      lists(["lint", "pdf", "unused"]);
      seed([preset("a", "Alpha", { skills: ["lint", "pdf"] })]);
      await show();
      await vi.waitFor(() => expect(chips("skills")).toEqual(["lint", "pdf"]));
      expect(host.querySelector('[data-kit-item="unused"]')).toBeNull();
      expect(missingRows("skills")).toEqual([]);
    });

    it("shows the names at once, from the preset itself, while the folder's lists are still read", async () => {
      let release!: () => void;
      extensionsGate = new Promise<void>((resolve) => (release = resolve));
      lists(["lint"]);
      seed([preset("a", "Alpha", { skills: ["lint", "ghost"] })]);
      await show();
      // The read is held: the names are there, none yet called missing.
      expect(chips("skills")).toEqual(["lint", "ghost"]);
      expect(missingRows("skills")).toEqual([]);
      await act(async () => release());
      // Read: what the folder lacks leaves the chips for a row of its own.
      await vi.waitFor(() => expect(chips("skills")).toEqual(["lint"]));
      expect(missingRows("skills")).toEqual(["ghost"]);
    });

    it("says a plugin by its name without its marketplace, the whole id and its line on hover", async () => {
      extensions.plugins = [item("linear@claude-plugins-official", { name: "linear@claude-plugins-official", description: "Tickets from Linear" })];
      seed([preset("a", "Alpha", { plugins: ["linear@claude-plugins-official"] })]);
      await show();
      await vi.waitFor(() => expect(chips("plugins")).toEqual(["linear@claude-plugins-official"]));
      const chip = kit("plugins")!.querySelector<HTMLElement>("[data-kit-item]")!;
      expect(chip.textContent).toBe("linear");
      expect(chip.title).toBe("linear@claude-plugins-official\nTickets from Linear");
    });

    it("shows what comes with its plugins apart from what it names, and agrees with the whole list", async () => {
      extensions.plugins = [item("pack@market"), item("other@market")];
      extensions.skills = [item("lint"), item("draw"), item("pack:shoot", { source: "plugin", fixed: "plugin", plugin: "pack@market" }), item("other:x", { source: "plugin", fixed: "plugin", plugin: "other@market" })];
      extensions.mcp = [item("pack_server", { source: "plugin", plugin: "pack@market" })];
      seed([preset("a", "Alpha", { skills: ["lint"], plugins: ["pack@market"] })]);
      await show();
      await vi.waitFor(() => expect(kit("skills")!.querySelector("[data-kit-follows]")?.textContent).toBe("+1 with its plugins"));
      expect(kit("skills")!.querySelector("[data-kit-count]")!.textContent).toBe("1");
      expect([...kit("skills")!.querySelectorAll("[data-kit-follow-item]")].map((n) => n.textContent)).toEqual(["pack:shoot"]);
      // A server its plugin brings runs: the kind never says None.
      expect(kit("mcp")!.querySelector("[data-kit-follows]")!.textContent).toBe("+1 with its plugins");
      expect(kit("mcp")!.textContent).not.toContain("None");
      await press(edit("skills"));
      expect(kit("skills")!.textContent).toContain("2 of 4 on");
    });

    it("lists a skill the project keeps in dummyPlane, and turns it on by its id", async () => {
      extensions.skills = [item("dummyplane:release-notes", { source: "app", description: "Writes the notes" })];
      seed([preset("a", "Alpha")]);
      await show();
      await press(edit("skills"));
      await vi.waitFor(() => expect(kit("skills")!.querySelector('[data-extension="dummyplane:release-notes"]')).not.toBeNull());
      await press(kit("skills")!.querySelector('[data-extension="dummyplane:release-notes"] [role="switch"]')!);
      await vi.waitFor(() => expect(saved().presets[0].skills).toEqual(["dummyplane:release-notes"]));
      await press(edit("skills"));
      expect([...kit("skills")!.querySelectorAll("[data-kit-item]")].map((n) => n.textContent)).toEqual(["dummyplane:release-notes"]);
    });

    it("says what a kind loads when it holds none, and offers Add where Edit stood", async () => {
      seed([preset("a", "Alpha", { skills: ["lint"] })]);
      lists(["lint"]);
      await show();
      expect(kit("skills")!.textContent).not.toContain("None:");
      expect(edit("skills").textContent).toBe("Edit");
      expect(edit("skills").getAttribute("aria-label")).toBe("Edit Skills");
      expect(kit("plugins")!.textContent).toContain("None: it loads no plugins");
      expect(kit("mcp")!.textContent).toContain("None: only dummyPlane's own tools");
      expect(kit("agents")!.textContent).toContain("None: it can start no sub-agents of yours");
      expect(edit("plugins").textContent).toBe("Add");
      expect(edit("plugins").getAttribute("aria-label")).toBe("Add Plugins");
      expect(kit("skills")!.querySelector("ul")!.getAttribute("aria-label")).toBe("Skills");
    });
  });

  describe("what the folder lacks", () => {
    it("is a row for each name, with why, under the chips, and counted", async () => {
      lists(["lint"]);
      seed([preset("a", "Alpha", { skills: ["lint", "ghost"] })]);
      missingAnswer = [{ kind: "skill", name: "ghost", reason: "notInstalled" }];
      await show();
      await vi.waitFor(() => expect(missingRows("skills")).toEqual(["ghost"]));
      expect(chips("skills")).toEqual(["lint"]);
      const missingRow = kit("skills")!.querySelector<HTMLElement>('[data-preset-missing-item="ghost"]')!;
      expect(missingRow.textContent).toContain("ghost");
      expect(missingRow.textContent).toContain("Not installed in this folder");
      expect(kit("skills")!.textContent).toContain("1 missing");
      expect(kit("skills")!.querySelector('ul[aria-label="Missing here"]')).not.toBeNull();
      // The names are all counted, the missing ones too.
      expect(kit("skills")!.querySelector("[data-kit-count]")?.textContent).toBe("2");
    });

    it("says the launch's own reason when it gave one: a project server not approved, though the folder lists it", async () => {
      extensions.mcp = [item("proj", { source: "project" })];
      seed([preset("a", "Alpha", { mcpServers: ["proj"] })]);
      missingAnswer = [{ kind: "mcpServer", name: "proj", reason: "notApproved" }];
      await show();
      await vi.waitFor(() => expect(missingRows("mcp")).toEqual(["proj"]));
      expect(kit("mcp")!.querySelector('[data-preset-missing-item="proj"]')!.textContent).toContain("A project MCP server you haven't approved: approve it in Claude to let it run");
      expect(chips("mcp")).toEqual([]);
    });

    it("offers Install on a plugin that is missing, and on no other kind", async () => {
      lists(["lint"]);
      seed([preset("a", "Alpha", { plugins: ["ghost@market"], skills: ["lint", "gone"] })]);
      missingAnswer = [
        { kind: "plugin", name: "ghost@market", reason: "notInstalled" },
        { kind: "skill", name: "gone", reason: "notInstalled" },
      ];
      await show();
      await vi.waitFor(() => expect(missingRows("plugins")).toEqual(["ghost@market"]));
      await vi.waitFor(() => expect(missingRows("skills")).toEqual(["gone"]));
      const install = kit("plugins")!.querySelector<HTMLButtonElement>('button[aria-label="Install ghost@market in a terminal"]')!;
      expect(install.textContent).toBe("Install");
      await press(install);
      expect(installPresetPlugin).toHaveBeenCalledWith("ghost@market");
      expect(kit("skills")!.querySelector("[data-preset-missing-item] button")).toBeNull();
    });

    it("offers no Install on a plugin name the shell must not see", async () => {
      seed([preset("a", "Alpha", { plugins: ["bad name; rm"] })]);
      missingAnswer = [{ kind: "plugin", name: "bad name; rm", reason: "notInstalled" }];
      await show();
      await vi.waitFor(() => expect(missingRows("plugins")).toEqual(["bad name; rm"]));
      expect(kit("plugins")!.querySelector("[data-preset-missing-item] button")).toBeNull();
    });

    it("shows no empty-kind line over a row that is missing: a kind with only missing names is not 'None'", async () => {
      lists(["lint"]);
      seed([preset("a", "Alpha", { skills: ["gone"] })]);
      missingAnswer = [{ kind: "skill", name: "gone", reason: "notInstalled" }];
      await show();
      await vi.waitFor(() => expect(missingRows("skills")).toEqual(["gone"]));
      expect(kit("skills")!.textContent).not.toContain("None:");
      expect(chips("skills")).toEqual([]);
    });

    it("counts them in the head too, over every kind", async () => {
      lists(["lint"]);
      extensions.plugins = [];
      seed([preset("a", "Alpha", { skills: ["lint", "gone"], plugins: ["ghost@market"] })]);
      missingAnswer = [
        { kind: "skill", name: "gone", reason: "notInstalled" },
        { kind: "plugin", name: "ghost@market", reason: "notInstalled" },
      ];
      await show();
      await vi.waitFor(() => expect(editor()!.querySelector("[data-missing-count]")?.textContent).toBe("2 missing"));
    });
  });

  describe("Edit", () => {
    it("opens the kind's whole list in place of its names, a switch at the end of each row, and reads Done", async () => {
      lists(["lint", "pdf", "docs"]);
      seed([preset("a", "Alpha", { skills: ["lint"] })]);
      await show();
      await openPicker("skills");
      expect(edit("skills").textContent).toBe("Done");
      expect(edit("skills").getAttribute("aria-expanded")).toBe("true");
      expect(pickerNames("skills")).toHaveLength(3);
      // The names stand in the list now, not as chips beside it.
      expect(kit("skills")!.querySelector("[data-kit-item]")).toBeNull();
      // Its switch stands at the row's end, after the name it turns on.
      const first = picker("skills")!.querySelector("li[data-extension]")!;
      expect(first.lastElementChild!.querySelector('[role="switch"]')).not.toBeNull();
      expect(isOn("skills", "lint")).toBe(true);
      expect(isOn("skills", "pdf")).toBe(false);
      // Only the block asked for is open.
      expect(picker("plugins")).toBeNull();
    });

    it("lists the items on first, in the order the list had when it opened: toggling never moves a row", async () => {
      lists(["a", "b", "c", "d"]);
      seed([preset("p", "Alpha", { skills: ["c"] })]);
      await show();
      await openPicker("skills");
      expect(pickerNames("skills")).toEqual(["c", "a", "b", "d"]);
      // Turning d on would stand it second if the list were sorted again: it stays where it was.
      await press(box("skills", "d"));
      await vi.waitFor(() => expect(saved().presets[0].skills).toEqual(["c", "d"]));
      expect(pickerNames("skills")).toEqual(["c", "a", "b", "d"]);
      // And c off does not send it down.
      await press(box("skills", "c"));
      await vi.waitFor(() => expect(saved().presets[0].skills).toEqual(["d"]));
      expect(pickerNames("skills")).toEqual(["c", "a", "b", "d"]);
      expect(isOn("skills", "c")).toBe(false);
      expect(isOn("skills", "d")).toBe(true);
    });

    it("saves the preset at each toggle, the names it holds as a set: on adds, off drops, the others untouched", async () => {
      lists(["a", "b", "c"]);
      seed([preset("p", "Alpha", { skills: ["a", "ghost"] })]);
      missingAnswer = [{ kind: "skill", name: "ghost", reason: "notInstalled" }];
      await show();
      await openPicker("skills");
      await press(box("skills", "b"));
      await vi.waitFor(() => expect(saved().presets[0].skills).toEqual(["a", "ghost", "b"]));
      await press(box("skills", "a"));
      await vi.waitFor(() => expect(saved().presets[0].skills).toEqual(["ghost", "b"]));
      // The footer says it saved.
      await vi.waitFor(() => expect(host.querySelector("[data-preset-footer]")?.hasAttribute("data-saved")).toBe(true));
    });

    it("keeps a name the folder lacks as a row, on, and drops it when it is turned off", async () => {
      lists(["a"]);
      seed([preset("p", "Alpha", { skills: ["ghost"] })]);
      missingAnswer = [{ kind: "skill", name: "ghost", reason: "notInstalled" }];
      await show();
      await openPicker("skills");
      expect(pickerNames("skills")).toEqual(["ghost", "a"]);
      expect(isOn("skills", "ghost")).toBe(true);
      expect(picker("skills")!.querySelector('li[data-extension="ghost"]')!.textContent).toContain("Not installed in this folder");
      await press(box("skills", "ghost"));
      await vi.waitFor(() => expect(saved().presets[0].skills).toEqual([]));
    });

    it("leaves a plugin's own skills to their plugin: shown, fixed, on while the plugin is", async () => {
      extensions.skills = [item("lint"), item("pl:review", { source: "plugin", fixed: "plugin", plugin: "pl@market" })];
      seed([preset("p", "Alpha", { skills: ["lint"], plugins: ["pl@market"] })]);
      await show();
      await openPicker("skills");
      const own = picker("skills")!.querySelector<HTMLElement>('li[data-extension="pl:review"] [role="switch"]')!;
      expect(own.getAttribute("aria-checked")).toBe("true");
      expect(own.hasAttribute("disabled") || own.getAttribute("aria-disabled") === "true" || own.hasAttribute("data-disabled")).toBe(true);
      const before = settings.get(KEY);
      await press(own);
      expect(settings.get(KEY)).toBe(before);
    });

    it("has dummyPlane's own MCP server on and fixed", async () => {
      extensions.mcp = [item("dummyplane", { source: "app", fixed: "own" }), item("playwright")];
      seed([preset("p", "Alpha")]);
      await show();
      await openPicker("mcp");
      const own = picker("mcp")!.querySelector<HTMLElement>('li[data-extension="dummyplane"] [role="switch"]')!;
      expect(own.getAttribute("aria-checked")).toBe("true");
      expect(own.hasAttribute("disabled") || own.getAttribute("aria-disabled") === "true" || own.hasAttribute("data-disabled")).toBe(true);
      expect(picker("mcp")!.querySelector('li[data-extension="playwright"] [role="switch"]')!.getAttribute("aria-checked")).toBe("false");
    });

    it("has a search from nine items, and none under that", async () => {
      lists(Array.from({ length: 8 }, (_, i) => `s${i}`));
      seed([preset("p", "Alpha")]);
      await show();
      await openPicker("skills");
      expect(picker("skills")!.querySelector('input[aria-label="Search skills"]')).toBeNull();
      await press(edit("skills"));
      await vi.waitFor(() => expect(picker("skills")).toBeNull());
      lists(Array.from({ length: 9 }, (_, i) => `s${i}`));
      // The lists are read again by the next preset shown: pick another and come back.
      seed([preset("p", "Alpha"), preset("q", "Beta")]);
      agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
      await act(async () => root.render(null));
      await show();
      await openPicker("skills");
      expect(picker("skills")!.querySelector('input[aria-label="Search skills"]')).not.toBeNull();
    });

    it("narrows the list as the search is typed, and Select all and Unselect all switch the names shown", async () => {
      lists(["alpha1", "alpha2", "beta1", "beta2", "gamma1", "gamma2", "delta1", "delta2", "eps1"]);
      seed([preset("p", "Alpha", { skills: ["beta1"] })]);
      await show();
      await openPicker("skills");
      const search = picker("skills")!.querySelector<HTMLInputElement>('input[aria-label="Search skills"]')!;
      await fill(search, "alpha");
      expect(pickerNames("skills")).toEqual(["alpha1", "alpha2"]);
      const button = (text: string) => [...picker("skills")!.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text)!;
      await press(button("Select all"));
      // Only what the search shows is switched: beta1 stays as it was.
      await vi.waitFor(() => expect(saved().presets[0].skills).toEqual(["beta1", "alpha1", "alpha2"]));
      await press(button("Unselect all"));
      await vi.waitFor(() => expect(saved().presets[0].skills).toEqual(["beta1"]));
      await fill(search, "nothing");
      expect(picker("skills")!.textContent).toContain("Nothing matches “nothing”");
    });

    it("says how many are on, Select all disabled when all are and Unselect all when none is", async () => {
      lists(["a", "b"]);
      seed([preset("p", "Alpha", { skills: ["a", "b"] })]);
      await show();
      await openPicker("skills");
      const button = (text: string) => [...picker("skills")!.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text)!;
      expect(picker("skills")!.textContent).toContain("2 of 2 on");
      expect(button("Select all").disabled).toBe(true);
      expect(button("Unselect all").disabled).toBe(false);
      await press(button("Unselect all"));
      await vi.waitFor(() => expect(saved().presets[0].skills).toEqual([]));
      expect(button("Unselect all").disabled).toBe(true);
      expect(button("Select all").disabled).toBe(false);
    });

    it("closes on Done, the keyboard back on the button, which reads Edit again, the names as chips", async () => {
      lists(["a", "b"]);
      seed([preset("p", "Alpha", { skills: ["a"] })]);
      await show();
      await openPicker("skills");
      await press(edit("skills"));
      expect(picker("skills")).toBeNull();
      await vi.waitFor(() => expect(document.activeElement).toBe(edit("skills")));
      expect(edit("skills").textContent).toBe("Edit");
      expect(edit("skills").getAttribute("aria-expanded")).toBe("false");
      expect(chips("skills")).toEqual(["a"]);
    });

    it("closes on Escape from a row, the keyboard back on the button", async () => {
      lists(["a", "b"]);
      seed([preset("p", "Alpha", { skills: ["a"] })]);
      await show();
      await openPicker("skills");
      await act(async () => box("skills", "a").focus());
      await key(box("skills", "a"), "Escape");
      expect(picker("skills")).toBeNull();
      await vi.waitFor(() => expect(document.activeElement).toBe(edit("skills")));
    });

    it("leaves an Escape the search used to the search: it clears the text, the list stays open", async () => {
      lists(Array.from({ length: 9 }, (_, i) => `s${i}`));
      seed([preset("p", "Alpha")]);
      await show();
      await openPicker("skills");
      const search = picker("skills")!.querySelector<HTMLInputElement>('input[aria-label="Search skills"]')!;
      await act(async () => search.focus());
      await fill(search, "s1");
      expect(pickerNames("skills")).toEqual(["s1"]);
      await key(search, "Escape");
      expect(search.value).toBe("");
      expect(picker("skills")).not.toBeNull();
      expect(pickerNames("skills")).toHaveLength(9);
    });

    it("says it is reading while the folder's lists are", async () => {
      let release!: () => void;
      extensionsGate = new Promise<void>((resolve) => (release = resolve));
      lists(["a"]);
      seed([preset("p", "Alpha", { skills: ["a"] })]);
      await show();
      await press(edit("skills"));
      expect(picker("skills")!.textContent).toContain("Reading what this folder has…");
      await act(async () => release());
      await vi.waitFor(() => expect(picker("skills")!.querySelector("li[data-extension]")).not.toBeNull());
    });

    it("says it could not read the folder's list, and reads it again on Try again", async () => {
      extensionsFail = true;
      seed([preset("p", "Alpha", { skills: ["a"] })]);
      await show();
      await vi.waitFor(() => expect(edit("skills")).not.toBeNull());
      await press(edit("skills"));
      await vi.waitFor(() => expect(picker("skills")!.textContent).toContain("Could not read the list"));
      extensionsFail = false;
      lists(["a", "b"]);
      await press([...picker("skills")!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Try again")!);
      await vi.waitFor(() => expect(pickerNames("skills")).toEqual(["a", "b"]));
    });

    it("says there are none in the folder when it has none", async () => {
      seed([preset("p", "Alpha")]);
      await show();
      await press(edit("skills"));
      await vi.waitFor(() => expect(picker("skills")!.textContent).toContain("No skills in repo or your Claude folder"));
    });
  });

  describe("the MCP servers' block holds the servers the preset carries", () => {
    it("is one quiet line with Add an MCP server when it carries none", async () => {
      seed([preset("p", "Alpha")]);
      await show();
      const carried = kit("mcp")!.querySelector<HTMLElement>("[data-carried-servers]")!;
      expect(carried.textContent).toContain("Its own MCP servers");
      expect(carried.textContent).toContain("Started for this preset alone; nothing is installed on this PC");
      expect([...carried.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(["Add an MCP server"]);
      expect(carried.querySelector("ul")).toBeNull();
      expect(host.querySelectorAll("[data-carried-servers]")).toHaveLength(1);
    });

    it("counts a carried server as one of its servers, never beside a None, and says None once it has gone", async () => {
      seed([preset("p", "Alpha", { carriedMcpServers: [{ name: "playwright", command: "npx", args: [], env: {} }] })]);
      await show();
      expect(kit("mcp")!.querySelector("[data-kit-count]")?.textContent).toBe("1");
      expect(kit("mcp")!.textContent).not.toContain("None");
      await act(async () => void (await agentPresetsStore.getState().update(PROJECT, "p", { carriedMcpServers: [] })));
      expect(kit("mcp")!.querySelector("[data-kit-count]")).toBeNull();
      expect(kit("mcp")!.textContent).toContain("None: only dummyPlane's own tools");
    });

    it("opens a form on Add an MCP server, and saves what is filled in as a server the preset carries", async () => {
      seed([preset("p", "Alpha")]);
      await show();
      await press([...kit("mcp")!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Add an MCP server")!);
      const form = host.querySelector<HTMLFormElement>("[data-server-form]")!;
      const [name, command, args] = form.querySelectorAll("input");
      await fill(name, "playwright");
      await fill(command, "npx");
      await fill(args, "@playwright/mcp@latest --headless");
      await press([...form.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Save")!);
      await vi.waitFor(() => expect(saved().presets[0].carriedMcpServers).toEqual([{ name: "playwright", command: "npx", args: ["@playwright/mcp@latest", "--headless"], env: {} }]));
      await vi.waitFor(() => expect(host.querySelector('[data-carried-server="playwright"]')).not.toBeNull());
      expect(kit("mcp")!.querySelector("[data-kit-count]")?.textContent).toBe("1");
    });

    it("lists the servers it carries, each with its command, when it has some, and the count follows", async () => {
      seed([preset("p", "Alpha", { mcpServers: ["one"], carriedMcpServers: [{ name: "playwright", command: "npx", args: ["a", "b"], env: {} }] })]);
      missingAnswer = [];
      await show();
      const server = host.querySelector<HTMLElement>('[data-carried-server="playwright"]')!;
      expect(server.textContent).toContain("playwright");
      expect(server.textContent).toContain("npx a b");
      expect(kit("mcp")!.querySelector("[data-kit-count]")?.textContent).toBe("2");
      expect(kit("mcp")!.querySelector("[data-carried-servers] button")!.textContent).toContain("Add an MCP server");
      expect(server.querySelector('button[aria-label="Edit playwright"]')).not.toBeNull();
    });

    it("says what this PC lacks to run one, and removes one on its button", async () => {
      seed([preset("p", "Alpha", { carriedMcpServers: [{ name: "playwright", command: "npx", args: [], env: {} }] })]);
      missingAnswer = [{ kind: "mcpServer", name: "playwright", reason: "commandNotFound", detail: "npx" }];
      await show();
      await vi.waitFor(() => expect(host.querySelector("[data-server-missing]")).not.toBeNull());
      expect(host.querySelector("[data-server-missing]")!.textContent).toContain("Needs Node.js (npx)");
      await press(host.querySelector('button[aria-label="Remove playwright"]')!);
      await vi.waitFor(() => expect(saved().presets[0].carriedMcpServers).toEqual([]));
      await vi.waitFor(() => expect(host.querySelector("[data-carried-server]")).toBeNull());
      expect(kit("mcp")!.querySelector("[data-carried-servers] ul")).toBeNull();
    });

    it("says a refusal under its form and keeps the form open", async () => {
      seed([preset("p", "Alpha")]);
      await show();
      await press([...kit("mcp")!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Add an MCP server")!);
      const form = host.querySelector<HTMLFormElement>("[data-server-form]")!;
      await fill(form.querySelectorAll("input")[0], "playwright");
      await press([...form.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Save")!);
      await vi.waitFor(() => expect(form.querySelector('[role="alert"]')?.textContent).toBe("An MCP server needs a name and a command"));
      expect(host.querySelector("[data-server-form]")).not.toBeNull();
      expect(saved().presets[0].carriedMcpServers).toEqual([]);
    });
  });
});

describe("how it launches", () => {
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
  const foldRows = () => [...host.querySelectorAll("[data-preset-not-on-part]")].map((r) => r.textContent);
  const openFold = () => press(host.querySelector("[data-preset-not-on] button")!);
  const stored = (id: string) => saved().presets.find((p) => p.id === id)!;
  const kitBlocks = () => [...host.querySelectorAll<HTMLElement>("[data-preset-kit] [data-kit]")].map((block) => block.dataset.kit);

  it("offers every CLI that takes a part of one, and Claude's page stays as it was", async () => {
    seed([preset("a", "Alpha", { model: "claude-opus-5-6", effort: "high" })]);
    await show();
    expect(await optionsOf("Runs on")).toEqual(["Claude", "Codex", "Gemini", "Grok Build"]);
    expect(host.querySelector('[data-preset-agent="claude"]')).not.toBeNull();
    expect(kitBlocks()).toEqual(["skills", "plugins", "mcp", "agents"]);
    expect(host.querySelector("[data-preset-not-on]")).toBeNull();
    expect(host.querySelector("[data-carried-servers]")).not.toBeNull();
    expect(instructionsField()).not.toBeNull();
  });

  it("puts each field's name over its control, the fields of one row, only those the CLI takes", async () => {
    seed([preset("a", "Alpha", { permission: "edits" })]);
    await show();
    for (const text of ["Model", "Effort", "Permissions"]) {
      const l = label(text)!;
      expect(l, text).toBeDefined();
      expect(control(text), text).not.toBeNull();
      // The label comes before its control in the page: it stands over it.
      expect(l.compareDocumentPosition(control(text)!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(control("Model")!.textContent).toBe("Picked for each task");
    expect(control("Permissions")!.textContent).toBe("Edit files");
    // What it does, under the permission chosen, and under a model not chosen.
    expect(host.textContent).toContain("The model router picks it; when that is off, the agent's own");
  });

  it("changes the CLI of a preset, clearing the model and the effort that were the old one's", async () => {
    seed([preset("a", "Alpha", { model: "claude-opus-5-6", effort: "high", permission: "edits", skills: ["pdf"], instructions: "Be brief." })]);
    await show();
    await pick("Runs on", "Codex");
    await vi.waitFor(() => expect(stored("a")).toMatchObject({ agent: "codex", model: null, effort: null, permission: "edits", skills: ["pdf"], instructions: "Be brief." }));
    expect(host.querySelector('[data-preset-agent="codex"]')).not.toBeNull();
    expect(kitBlocks()).toEqual(["skills", "plugins", "mcp"]);
    // Its row moves to its CLI's group, which the repo's other presets are not in.
    expect(rowName(chosen()!)).toBe("Alpha");
  });

  it("gives a Codex preset its own models and the levels of the model chosen, Ultra among them only where its sub-agents are on", async () => {
    seed([preset("a", "Alpha", { agent: "codex" })]);
    await show();
    await vi.waitFor(() => expect(optionsOf("Model")).resolves.toEqual(["Picked for each task", "GPT-6-Sol"]));
    await pick("Model", "GPT-6-Sol");
    await vi.waitFor(() => expect(stored("a").model).toBe("gpt-6-sol"));
    // Sub-agents open as terminals by default, which keeps Codex's own off: no Ultra.
    await vi.waitFor(() => expect(optionsOf("Effort")).resolves.toEqual(["The agent's own", "Low", "High"]));
    expect(host.textContent).toContain("No Ultra here");
  });

  it("lists what Codex finds in the folder under Skills, in the kit's own list, and saves the ones switched on", async () => {
    seed([preset("a", "Alpha", { agent: "codex" })]);
    await show();
    await press(host.querySelector('[data-kit-edit="skills"]')!);
    await vi.waitFor(() => expect(host.querySelector('[data-kit-picker="skills"] li[data-extension="imagegen"]')).not.toBeNull());
    expect(host.querySelector('[data-kit-picker="skills"] li[data-extension="pdf"]')).not.toBeNull();
    const toggle = host.querySelector<HTMLElement>('[data-kit-picker="skills"] li[data-extension="imagegen"] [role="switch"]');
    expect(toggle).not.toBeNull();
    await press(toggle!);
    await vi.waitFor(() => expect(stored("a").skills).toEqual(["imagegen"]));
    // Claude's own files are not here: no subagents, no servers a preset carries.
    expect(host.querySelector('[data-kit="agents"]')).toBeNull();
    expect(host.querySelector("[data-carried-servers]")).toBeNull();
  });

  it("says what Gemini cannot take under Not on Gemini, shows the fields it has, and no kit", async () => {
    seed([preset("a", "Alpha", { agent: "gemini" })]);
    await show();
    expect(host.querySelector("[data-preset-kit]")).toBeNull();
    expect(label("Effort")).toBeUndefined();
    expect(label("Permissions")).toBeDefined();
    expect(instructionsField()).not.toBeNull();
    expect(foldRows()).toEqual([]);
    await openFold();
    expect(foldRows()).toEqual([
      "Effort: set in Gemini's settings only",
      "Skills: Not yet on Gemini",
      "Plugins: Not yet on Gemini",
      "MCP servers: Not yet on Gemini",
      "Sub-agents: Gemini has none of its own",
      "Its own MCP servers: Gemini has none of its own",
    ]);
  });

  it("folds Not on <CLI> at the page's foot, shut, and opens it on a click", async () => {
    seed([preset("a", "Alpha", { agent: "gemini" })]);
    await show();
    const fold = host.querySelector<HTMLElement>("[data-preset-not-on]")!;
    expect(fold.textContent).toBe("Not on Gemini");
    expect(fold.querySelector("button")!.getAttribute("aria-expanded")).toBe("false");
    // Last in the scroller, after the instructions.
    expect(instructionsField()!.compareDocumentPosition(fold) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await openFold();
    expect(fold.querySelector("button")!.getAttribute("aria-expanded")).toBe("true");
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
    // Grok takes an effort; the kit and the instructions it does not.
    expect(label("Effort")).toBeDefined();
    expect(host.querySelector("[data-preset-kit]")).toBeNull();
    expect(instructionsField()).toBeNull();
  });

  it("saves the model chosen, the effort and the permission, each as it is picked", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    await pick("Model", modelLabel("claude-opus-5-6"));
    await vi.waitFor(() => expect(stored("a").model).toBe("claude-opus-5-6"));
    await pick("Permissions", "Edit and run");
    await vi.waitFor(() => expect(stored("a").permission).toBe("work"));
    await pick("Permissions", "The agent's settings");
    await vi.waitFor(() => expect(stored("a").permission).toBeNull());
  });
});

describe("the instructions", () => {
  it("are a field of their own, saved when it is left, never at each key", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    const writes = settings.get(KEY);
    await fill(instructionsField()!, "You review the page.");
    expect(settings.get(KEY)).toBe(writes);
    await act(async () => void instructionsField()!.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    await vi.waitFor(() => expect(saved().presets[0].instructions).toBe("You review the page."));
    // The row says what it is for from them now.
    expect(purposeOf("Alpha")).toBe("You review the page.");
  });

  it("say their size under the field, in lines and characters, as it is typed", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    // Empty: no count.
    expect(editor()!.textContent).not.toMatch(/\d+ lines?/);
    await fill(instructionsField()!, "One\nTwo\nThree");
    expect(editor()!.textContent).toContain("3 lines · 13 characters");
    await fill(instructionsField()!, "x");
    expect(editor()!.textContent).toContain("1 line · 1 character");
    await fill(instructionsField()!, "");
    expect(editor()!.textContent).not.toMatch(/\d+ lines?/);
  });

  it("show what the preset has, with its size", async () => {
    seed([preset("a", "Alpha", { instructions: "Be brief.\nBe kind." })]);
    await show();
    expect(instructionsField()!.value).toBe("Be brief.\nBe kind.");
    expect(editor()!.textContent).toContain("2 lines · 18 characters");
  });

  it("save nothing when they were left as they were", async () => {
    seed([preset("a", "Alpha", { instructions: "Be brief." })]);
    await show();
    const writes = settings.get(KEY);
    await act(async () => void instructionsField()!.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    expect(settings.get(KEY)).toBe(writes);
  });

  it("are another preset's own: picking it shows its text", async () => {
    seed([preset("a", "Alpha", { instructions: "First." }), preset("b", "Beta", { instructions: "Second." })]);
    await show();
    await press(row("Beta"));
    expect(instructionsField()!.value).toBe("Second.");
  });
});

describe("the New preset dialog", () => {
  const playwright: AgentPresetTemplate = {
    id: "playwright",
    description: () => "Drives a browser to check a page",
    preset: { name: "Playwright", mcpServers: ["playwright"], instructions: "Shoot each page" },
  };
  // An id of the registry's fleet roles: it stands under "Fleet roles".
  const fixer: AgentPresetTemplate = {
    id: "fixer",
    description: () => "Fixes one bug, test first",
    preset: { name: "Fixer", model: "claude-opus-5-6", effort: "high", skills: ["tdd"], plugins: ["linear@market"], subagents: ["checker"], instructions: "Write the failing test first" },
  };
  const npxMissing: PresetMissing[] = [{ kind: "mcpServer", name: "playwright", reason: "commandNotFound", detail: "npx" }];

  const dialog = () => document.querySelector<HTMLElement>("[data-new-preset-dialog]");
  const optionIds = () => [...dialog()!.querySelectorAll<HTMLElement>('[role="option"]')].map((option) => option.dataset.template);
  const option = (id: string) => dialog()!.querySelector<HTMLElement>(`[role="option"][data-template="${id}"]`)!;
  const selected = () => [...dialog()!.querySelectorAll<HTMLElement>('[role="option"][aria-selected="true"]')].map((o) => o.dataset.template);
  const preview = () => dialog()!.querySelector<HTMLElement>("[data-template-preview]")!;
  const confirmButton = () => dialog()!.querySelector<HTMLButtonElement>("[data-template-add]")!;
  const dialogButton = (text: string) => [...dialog()!.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text)!;
  const search = () => dialog()!.querySelector<HTMLInputElement>('input[aria-label="Search templates"]')!;
  const headings = () => [...dialog()!.querySelectorAll("ul[role=listbox] p")].map((p) => p.textContent);
  /** Opens the dialog the way a person does, from New preset…, and waits for its keyboard to settle on the list. */
  async function open(templates: readonly AgentPresetTemplate[] = [playwright, fixer]) {
    await show(templates);
    await press(newPresetButton());
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    await vi.waitFor(() => expect(dialog()!.contains(document.activeElement) && document.activeElement?.getAttribute("role") === "option").toBe(true));
  }
  /** Picks a template in the dialog, as a click on its row does. */
  const choose = (id: string) => press(option(id));

  describe("its list", () => {
    it("holds the blank preset first, then the templates under General and the fleet they are for", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      expect(optionIds()).toEqual(["blank", "playwright", "fixer"]);
      // One place to start a preset from: no drop-down of templates, no gallery, no tab is left beside New preset….
      expect([...host.querySelectorAll("button")].some((b) => b.textContent?.includes("New from template"))).toBe(false);
      expect(host.querySelector("[data-template-gallery], [data-template-menu], [data-section-tab]")).toBeNull();
      expect(headings()).toEqual(["General", "Bug sweep Fleet"]);
      expect(dialog()!.querySelector("ul[role=listbox]")!.getAttribute("aria-label")).toBe("Blank or a template");
      const groups = [...dialog()!.querySelectorAll<HTMLElement>("ul[role=group]")].map((group) => [group.getAttribute("aria-label"), [...group.querySelectorAll<HTMLElement>("[data-template]")].map((o) => o.dataset.template)]);
      expect(groups).toEqual([["General", ["playwright"]], ["Bug sweep Fleet", ["fixer"]]]);
    });

    it("has a heading for each fleet type of the registry, in their order, and walks the rows as they are listed", async () => {
      seed([preset("a", "Alpha")]);
      await open(AGENT_PRESET_TEMPLATES);
      expect(headings()).toEqual(["General", "Design audit Fleet", "Bug sweep Fleet", "Code review Fleet", "Security sweep Fleet", "Docs drift Fleet"]);
      const ids = optionIds();
      for (const next of ids.slice(1)) {
        await key(document.activeElement as HTMLElement, "ArrowDown");
        expect(selected()).toEqual([next]);
      }
    });

    it("says something else of each of its templates: no two rows share their line", () => {
      const shorts = Object.values(agentPresetsMessages.templateShorts);
      expect(new Set(shorts).size).toBe(shorts.length);
    });

    it("leaves a heading out when it would have nothing under it", async () => {
      seed([preset("a", "Alpha")]);
      await open([playwright]);
      expect(headings()).toEqual(["General"]);
    });

    it("says each row's name and a short line of what it is for", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      expect(option("blank").textContent).toBe("Blank preset" + "nothing loads but what you pick");
      expect(option("playwright").textContent).toContain("Playwright");
      // A template without a short line of its own shows its full line.
      expect(option("playwright").textContent).toContain("Drives a browser to check a page");
      expect(option("fixer").textContent).toContain("fixes one bug, test first");
    });

    it("has the registry's own templates, each once, when none is given", async () => {
      seed([preset("a", "Alpha")]);
      await show();
      await press(newPresetButton());
      await vi.waitFor(() => expect(dialog()).not.toBeNull());
      expect(optionIds()).toEqual(["blank", ...AGENT_PRESET_TEMPLATES.map((template) => template.id)]);
    });

    it("selects what it was opened on, the keyboard on it, with a roving tab stop", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      expect(selected()).toEqual(["blank"]);
      expect(document.activeElement).toBe(option("blank"));
      expect(option("blank").tabIndex).toBe(0);
      expect(option("playwright").tabIndex).toBe(-1);
      expect(option("fixer").tabIndex).toBe(-1);
    });

    it("moves with the arrows, Home and End, the chosen one's row taking the keyboard and the tab stop", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      await key(option("blank"), "ArrowDown");
      expect(selected()).toEqual(["playwright"]);
      expect(document.activeElement).toBe(option("playwright"));
      expect(option("playwright").tabIndex).toBe(0);
      expect(option("blank").tabIndex).toBe(-1);
      expect(preview().dataset.templatePreview).toBe("playwright");
      await key(option("playwright"), "End");
      expect(selected()).toEqual(["fixer"]);
      // The end stays the end.
      await key(option("fixer"), "ArrowDown");
      expect(selected()).toEqual(["fixer"]);
      await key(option("fixer"), "ArrowUp");
      expect(selected()).toEqual(["playwright"]);
      await key(option("playwright"), "Home");
      expect(selected()).toEqual(["blank"]);
      await key(option("blank"), "ArrowUp");
      expect(selected()).toEqual(["blank"]);
    });

    it("selects a row on a click, adding nothing", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      const before = settings.get(KEY);
      await choose("fixer");
      expect(selected()).toEqual(["fixer"]);
      expect(preview().dataset.templatePreview).toBe("fixer");
      expect(names()).toEqual(["Alpha"]);
      expect(settings.get(KEY)).toBe(before);
    });

    it("starts each opening on the blank preset, the search empty", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      await choose("fixer");
      await fill(search(), "play");
      await press(dialogButton("Cancel"));
      await vi.waitFor(() => expect(dialog()).toBeNull());
      await press(newPresetButton());
      await vi.waitFor(() => expect(dialog()).not.toBeNull());
      expect(selected()).toEqual(["blank"]);
      expect(search().value).toBe("");
      expect(optionIds()).toEqual(["blank", "playwright", "fixer"]);
    });
  });

  describe("its search", () => {
    it("narrows the templates by name, by their line and by their short line, and hides the blank preset", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      await fill(search(), "play");
      expect(optionIds()).toEqual(["playwright"]);
      await fill(search(), "TEST FIRST");
      expect(optionIds()).toEqual(["fixer"]);
      await fill(search(), "browser");
      expect(optionIds()).toEqual(["playwright"]);
    });

    it("moves what is chosen to the first template left when it no longer shows, and keeps it while it does", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      await choose("fixer");
      await fill(search(), "fix");
      expect(selected()).toEqual(["fixer"]);
      await fill(search(), "play");
      expect(selected()).toEqual(["playwright"]);
      expect(preview().dataset.templatePreview).toBe("playwright");
    });

    it("says no template matches, with the words searched for, and the list is empty", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      await fill(search(), "  zzz  ");
      expect(optionIds()).toEqual([]);
      expect(dialog()!.textContent).toContain("No template matches “zzz”");
    });

    it("disables the confirm when no template matches: a search that shows nothing leaves nothing to add, and the preview is empty", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      await fill(search(), "zzz");
      expect(confirmButton().disabled).toBe(true);
      expect(preview().dataset.templatePreview).toBe("");
      expect(preview().textContent).toBe("");
      // Pressing it adds nothing.
      await press(confirmButton());
      expect(names()).toEqual(["Alpha"]);
      expect(dialog()).not.toBeNull();
    });

    it("keeps what was chosen through a search that matches nothing, and offers it again when the search shows it", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      await choose("fixer");
      await fill(search(), "zzz");
      expect(confirmButton().disabled).toBe(true);
      await fill(search(), "");
      expect(selected()).toEqual(["fixer"]);
      expect(preview().dataset.templatePreview).toBe("fixer");
      expect(confirmButton().disabled).toBe(false);
      expect(confirmButton().textContent).toBe("Add to this project");
    });

    it("offers the blank preset's button again when a search that matched nothing is cleared on it", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      await fill(search(), "zzz");
      await fill(search(), "");
      expect(selected()).toEqual(["blank"]);
      expect(confirmButton().disabled).toBe(false);
      expect(confirmButton().textContent).toBe("Create blank preset");
    });

    it("offers to clear a search that matches nothing, the keyboard back in the field", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      await fill(search(), "zzz");
      await press(dialogButton("Clear the search"));
      expect(search().value).toBe("");
      expect(document.activeElement).toBe(search());
      expect(optionIds()).toEqual(["blank", "playwright", "fixer"]);
    });

    it("empties the search on Escape, then closes", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      await act(async () => search().focus());
      await fill(search(), "play");
      await key(search(), "Escape");
      expect(dialog()).not.toBeNull();
      expect(search().value).toBe("");
      await key(search(), "Escape");
      await vi.waitFor(() => expect(dialog()).toBeNull());
    });

    it("adds nothing on Enter in the search when nothing matches", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      await act(async () => search().focus());
      await fill(search(), "zzz");
      await key(search(), "Enter");
      expect(names()).toEqual(["Alpha"]);
      expect(dialog()).not.toBeNull();
    });

    it("takes the keyboard to the first row on ArrowDown, and adds the chosen on Enter", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      await act(async () => search().focus());
      await fill(search(), "play");
      await key(search(), "ArrowDown");
      expect(document.activeElement).toBe(option("playwright"));
      await act(async () => search().focus());
      await key(search(), "Enter");
      await vi.waitFor(() => expect(names()).toEqual(["Alpha", "Playwright"]));
    });
  });

  describe("its preview", () => {
    it("says what the blank preset is, and offers to create it", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      expect(preview().dataset.templatePreview).toBe("blank");
      expect(preview().textContent).toContain("Blank preset");
      expect(preview().textContent).toContain("Nothing loads but what you pick");
      expect(confirmButton().textContent).toBe("Create blank preset");
      expect(confirmButton().disabled).toBe(false);
      expect(preview().querySelector("[data-template-missing]")).toBeNull();
    });

    it("reads a template before it is added: its line, its model and effort, its kit by name, its instructions", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      await choose("fixer");
      const text = preview().textContent!;
      expect(preview().dataset.templatePreview).toBe("fixer");
      expect(text).toContain("Fixer");
      expect(text).toContain("Fixes one bug, test first");
      const facts = [...preview().querySelectorAll("dt")].map((dt) => [dt.textContent, dt.nextElementSibling!.textContent]);
      expect(facts).toEqual([["Model", modelLabel("claude-opus-5-6")], ["Effort", "High"], ["Skills", "tdd"], ["Plugins", "linear"], ["Sub-agents", "checker"]]);
      // The kit by name, kind by kind, a plugin without its marketplace.
      const chip = (name: string) => [...preview().querySelectorAll("li")].some((li) => li.textContent === name);
      expect(chip("tdd") && chip("linear") && chip("checker")).toBe(true);
      expect(text).toContain("Instructions");
      expect(text).toContain("Write the failing test first");
      expect(confirmButton().textContent).toBe("Add to this project");
    });

    it("shows the instructions as the agent gets them: a tool's underscores stay, a heading and a list take their look", async () => {
      seed([preset("a", "Alpha")]);
      await open([{ id: "plain", description: () => "Named tools", preset: { name: "Plain", instructions: "# Tools\nUse mcp__playwright__browser_<name>.\n- **Never** edit" } }]);
      await choose("plain");
      const shown = preview().querySelector("[data-template-instructions]")!;
      expect(shown.querySelector("h5")!.textContent).toBe("Tools");
      expect(shown.textContent).toContain("Use mcp__playwright__browser_<name>.");
      expect(shown.textContent).toContain("**Never** edit");
    });

    it("says the router decides when the template names no model, and that nothing is loaded when its kit is empty", async () => {
      seed([preset("a", "Alpha")]);
      await open([{ id: "plain", description: () => "Nothing set", preset: { name: "Plain" } }]);
      await choose("plain");
      expect(preview().textContent).toContain("Picked for each task");
      expect(preview().textContent).toContain("No skills, plugins or MCP servers: its instructions do the work");
      expect(preview().textContent).not.toContain("Instructions");
    });

    it("counts what this PC lacks of it, each item with why, read in the repo's folder, adding nothing", async () => {
      missingAnswer = npxMissing;
      seed([preset("a", "Alpha")]);
      await open();
      const before = settings.get(KEY);
      await choose("playwright");
      await vi.waitFor(() => expect(preview().querySelector('[data-template-missing] [data-missing-item="playwright"]')).not.toBeNull());
      const missing = preview().querySelector("[data-template-missing]")!;
      expect(missing.textContent).toContain("1 thing it uses is missing on this PC");
      expect(missing.querySelector('[data-missing-item="playwright"]')!.textContent).toContain("Node.js");
      expect(missingAsked.find((a) => a.preset.mcpServers?.includes("playwright") && a.cwd === FOLDER)).toBeDefined();
      expect(names()).toEqual(["Alpha"]);
      expect(settings.get(KEY)).toBe(before);
    });

    it("says everything it uses is here when nothing is missing", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      await choose("playwright");
      await vi.waitFor(() => expect(preview().querySelector("[data-template-missing]")?.textContent).toContain("Everything it uses is on this PC"));
      expect(preview().querySelector("[data-missing-item]")).toBeNull();
    });

    it("says it is checking while the read is out", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      await choose("playwright");
      // Before the answer comes, a line says what it waits for (or the answer is already in: the line is one of the two).
      expect(preview().querySelector("[data-template-missing]")!.textContent).toMatch(/Checking what this PC has…|Everything it uses is on this PC/);
    });

    it("marks a template the repo has already, whatever the case, and says under which name it would be added", async () => {
      seed([preset("a", "Alpha"), preset("b", "playwright")]);
      await open();
      await choose("playwright");
      expect(preview().querySelector("[data-template-here]")?.textContent).toBe("In this project");
      expect(preview().textContent).toContain("Already in this project: it is added as Playwright (2)");
      await choose("fixer");
      expect(preview().querySelector("[data-template-here]")).toBeNull();
      expect(preview().textContent).not.toContain("Already in this repo");
    });
  });

  describe("confirming", () => {
    it("creates a blank preset on Create blank preset: New preset, chosen, its name field ready", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      await press(confirmButton());
      await vi.waitFor(() => expect(names()).toEqual(["Alpha", "New preset"]));
      await vi.waitFor(() => expect(dialog()).toBeNull());
      expect(rowName(chosen()!)).toBe("New preset");
      expect(editor()?.dataset.presetEditor).toBe(chosen()?.dataset.preset);
      await vi.waitFor(() => expect(document.activeElement).toBe(nameField()));
      await vi.waitFor(() => expect(saved().presets.map((p) => p.name)).toEqual(["Alpha", "New preset"]));
      expect(saved().presets[1]).toMatchObject({ agent: "claude", skills: [], plugins: [], mcpServers: [], instructions: "" });
    });

    it('adds a template on "Add to this project", as an ordinary preset, chosen, its description the template\'s line', async () => {
      missingAnswer = npxMissing;
      seed([preset("a", "Alpha")]);
      await open();
      await choose("playwright");
      await vi.waitFor(() => expect(preview().querySelector("[data-missing-item]")).not.toBeNull());
      await press(confirmButton());
      await vi.waitFor(() => expect(names()).toEqual(["Alpha", "Playwright"]));
      expect(rowName(chosen()!)).toBe("Playwright");
      expect(editor()?.dataset.presetEditor).toBe(chosen()?.dataset.preset);
      await vi.waitFor(() => expect(saved().presets.map((p) => p.name)).toEqual(["Alpha", "Playwright"]));
      expect(saved().presets[1]).toMatchObject({ agent: "claude", mcpServers: ["playwright"], instructions: "Shoot each page", skills: [], description: "Drives a browser to check a page" });
      await vi.waitFor(() => expect(dialog()).toBeNull());
      // The row says what it is for from that line, and what it loads.
      expect(purposeOf("Playwright")).toBe("Drives a browser to check a page");
      expect(summaryOf("Playwright")).toBe(NBSP("1 MCP server"));
    });

    it("gives the new row the keyboard, not the name field: a template's name is its own", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      await choose("playwright");
      await press(confirmButton());
      await vi.waitFor(() => expect(names()).toEqual(["Alpha", "Playwright"]));
      await vi.waitFor(() => expect(dialog()).toBeNull());
      await vi.waitFor(() => expect(document.activeElement).toBe(chosen()));
      expect(document.activeElement).not.toBe(nameField());
    });

    it("gives the first preset, added from the empty state, the keyboard on its row: the button that asked has gone", async () => {
      await show([playwright]);
      await press(host.querySelector("[data-browse-templates]")!);
      await vi.waitFor(() => expect(dialog()).not.toBeNull());
      await press(confirmButton());
      await vi.waitFor(() => expect(names()).toEqual(["Playwright"]));
      await vi.waitFor(() => expect(dialog()).toBeNull());
      await vi.waitFor(() => expect(document.activeElement).toBe(chosen()));
    });

    it('adds it under "Name (2)" when its name is taken, whatever the case', async () => {
      seed([preset("a", "playwright")]);
      await open();
      await choose("playwright");
      await press(confirmButton());
      await vi.waitFor(() => expect(names()).toEqual(["playwright", "Playwright (2)"]));
      expect(rowName(chosen()!)).toBe("Playwright (2)");
      await vi.waitFor(() => expect(saved().presets.map((p) => p.name)).toEqual(["playwright", "Playwright (2)"]));
    });

    it("adds what is chosen on Enter in the list", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      await key(option("blank"), "ArrowDown");
      await key(option("playwright"), "Enter");
      await vi.waitFor(() => expect(names()).toEqual(["Alpha", "Playwright"]));
      await vi.waitFor(() => expect(dialog()).toBeNull());
    });

    it("adds the blank preset on Enter when it is chosen", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      await key(option("blank"), "Enter");
      await vi.waitFor(() => expect(names()).toEqual(["Alpha", "New preset"]));
    });

    it("adds what a double click is on, as Enter would", async () => {
      seed([preset("a", "Alpha")]);
      await open();
      await choose("fixer");
      await act(async () => void option("fixer").dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true })));
      await vi.waitFor(() => expect(names()).toEqual(["Alpha", "Fixer"]));
      expect(saved().presets[1]).toMatchObject({ model: "claude-opus-5-6", effort: "high", skills: ["tdd"], plugins: ["linear@market"], subagents: ["checker"] });
    });

    it("adds nothing on Cancel, and nothing on Escape", async () => {
      missingAnswer = npxMissing;
      seed([preset("a", "Alpha")]);
      await open();
      const before = settings.get(KEY);
      await choose("playwright");
      await press(dialogButton("Cancel"));
      await vi.waitFor(() => expect(dialog()).toBeNull());
      expect(agentPresetsStore.getState().list(PROJECT).map((p) => p.name)).toEqual(["Alpha"]);
      expect(settings.get(KEY)).toBe(before);
      await press(newPresetButton());
      await vi.waitFor(() => expect(dialog()).not.toBeNull());
      await key(document.activeElement!, "Escape");
      await vi.waitFor(() => expect(dialog()).toBeNull());
      expect(settings.get(KEY)).toBe(before);
      expect(names()).toEqual(["Alpha"]);
    });

    it("returns the keyboard to the button that opened it when nothing is added", async () => {
      seed([preset("a", "Alpha")]);
      await show([playwright, fixer]);
      // A click of a script does not move the keyboard as a person's does: it is on the button first.
      await act(async () => newPresetButton().focus());
      await press(newPresetButton());
      await vi.waitFor(() => expect(dialog()).not.toBeNull());
      await press(dialogButton("Cancel"));
      await vi.waitFor(() => expect(dialog()).toBeNull());
      await vi.waitFor(() => expect(document.activeElement).toBe(newPresetButton()));
    });
  });

  describe("from the empty state", () => {
    it("opens on the blank preset from New blank preset", async () => {
      await show([playwright]);
      await press(host.querySelector("[data-empty-blank]")!);
      await vi.waitFor(() => expect(dialog()).not.toBeNull());
      expect(preview().dataset.templatePreview).toBe("blank");
      expect(names()).toEqual([]);
      await press(confirmButton());
      await vi.waitFor(() => expect(names()).toEqual(["New preset"]));
      expect(host.querySelector("[data-presets-empty]")).toBeNull();
    });

    it("opens on the first template from Browse templates", async () => {
      await show([playwright, fixer]);
      await press(host.querySelector("[data-browse-templates]")!);
      await vi.waitFor(() => expect(dialog()).not.toBeNull());
      expect(preview().dataset.templatePreview).toBe("playwright");
      expect(selected()).toEqual(["playwright"]);
      expect(names()).toEqual([]);
    });

    it("opens on the first template of the registry when none is given", async () => {
      await show();
      await press(host.querySelector("[data-browse-templates]")!);
      await vi.waitFor(() => expect(dialog()).not.toBeNull());
      expect(preview().dataset.templatePreview).toBe(AGENT_PRESET_TEMPLATES[0].id);
    });

    it("has no Browse templates while there are no templates: no button that leads nowhere", async () => {
      await show([]);
      expect(host.querySelector("[data-browse-templates]")).toBeNull();
      expect([...host.querySelectorAll("[data-presets-empty] button")].map((b) => b.textContent?.trim())).toEqual(["New blank preset"]);
    });
  });
});

describe("what other surfaces ask for", () => {
  const playwright: AgentPresetTemplate = {
    id: "playwright",
    description: () => "Drives a browser to check a page",
    preset: { name: "Playwright", mcpServers: ["playwright"], instructions: "Shoot each page" },
  };
  const dialog = () => document.querySelector<HTMLElement>("[data-new-preset-dialog]");
  const previewOf = () => dialog()?.querySelector<HTMLElement>("[data-template-preview]")?.dataset.templatePreview;
  const ask = (intent: NonNullable<ReturnType<typeof presetsIntentStore.getState>["intent"]>) => presetsIntentStore.setState({ intent });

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

  it("selects the name of a preset it just made, to type over", async () => {
    seed([preset("a", "Alpha"), preset("b", "New preset")]);
    ask({ kind: "fresh", projectId: PROJECT, presetId: "b" });
    await show();
    await vi.waitFor(() => expect(document.activeElement).toBe(nameField()));
    expect([nameField()!.selectionStart, nameField()!.selectionEnd]).toEqual([0, "New preset".length]);
  });

  it("chooses the preset a terminal's Edit named, and leaves the keyboard alone", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")]);
    ask({ kind: "edit", projectId: PROJECT, presetId: "b" });
    await show();
    expect(chosen()?.dataset.preset).toBe("b");
    expect(editor()?.dataset.presetEditor).toBe("b");
    expect(presetsIntentStore.getState().intent).toBeNull();
    expect(document.activeElement).not.toBe(nameField());
  });

  it("opens the New preset dialog on the blank preset when it is asked to, adding nothing", async () => {
    seed([preset("a", "Alpha")]);
    ask({ kind: "new", projectId: PROJECT });
    await show([playwright]);
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    expect(previewOf()).toBe("blank");
    expect(presetsIntentStore.getState().intent).toBeNull();
    expect(names()).toEqual(["Alpha"]);
  });

  it("opens the dialog on the template it picked, as if picked here, adding nothing until it is confirmed", async () => {
    seed([preset("a", "Alpha")]);
    ask({ kind: "template", projectId: PROJECT, templateId: "playwright" });
    await show([playwright]);
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    expect(previewOf()).toBe("playwright");
    expect(dialog()!.textContent).toContain("Drives a browser to check a page");
    expect(presetsIntentStore.getState().intent).toBeNull();
    expect(names()).toEqual(["Alpha"]);
    await press([...dialog()!.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Add to this project")!);
    await vi.waitFor(() => expect(names()).toEqual(["Alpha", "Playwright"]));
    await vi.waitFor(() => expect(dialog()).toBeNull());
  });

  it("takes a note that comes while it is on screen too", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")]);
    await show([playwright]);
    expect(chosen()?.dataset.preset).toBe("a");
    await act(async () => ask({ kind: "fresh", projectId: PROJECT, presetId: "b" }));
    expect(chosen()?.dataset.preset).toBe("b");
    await vi.waitFor(() => expect(document.activeElement).toBe(nameField()));
    await act(async () => ask({ kind: "template", projectId: PROJECT, templateId: "playwright" }));
    await vi.waitFor(() => expect(previewOf()).toBe("playwright"));
    expect(presetsIntentStore.getState().intent).toBeNull();
  });

  it("drops a note for another project", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")]);
    ask({ kind: "fresh", projectId: "other", presetId: "b" });
    await show([playwright]);
    expect(chosen()?.dataset.preset).toBe("a");
    expect(presetsIntentStore.getState().intent).toBeNull();
    expect(dialog()).toBeNull();
  });

  it("opens the dialog on the blank preset for a template it does not have", async () => {
    seed([preset("a", "Alpha")]);
    await show([playwright]);
    await act(async () => ask({ kind: "template", projectId: PROJECT, templateId: "gone" }));
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    expect(previewOf()).toBe("blank");
    expect(presetsIntentStore.getState().intent).toBeNull();
    expect(names()).toEqual(["Alpha"]);
  });
});

describe("agents' proposals", () => {
  const proposalRows = () => [...host.querySelectorAll<HTMLButtonElement>("button[data-proposal-item]")];
  const proposalRow = (id: string) => host.querySelector<HTMLButtonElement>(`button[data-proposal-item="${id}"]`)!;
  const pane = () => host.querySelector<HTMLElement>("[data-proposal-pane]");
  const headings = () => [...host.querySelectorAll("section[aria-label]:not([data-preset-editor])")].map((section) => section.getAttribute("aria-label"));
  const createFrom = (agentName: string, name: string, change: Partial<AgentPreset> = {}) => {
    const made = propose({ projectId: PROJECT, agentId: `node-${agentName}`, agentName, kind: "create", presetName: name, change: { name, ...change }, reason: `${name} would help`, sources: [] });
    if (!("proposal" in made)) throw new Error("refused");
    return made.proposal;
  };
  const updateFrom = (agentName: string, presetId: string, presetName: string, change: Partial<AgentPreset>) => {
    const made = propose({ projectId: PROJECT, agentId: `node-${agentName}`, agentName, kind: "update", presetId, presetName, change, reason: "It reads better", sources: [] });
    if (!("proposal" in made)) throw new Error("refused");
    return made.proposal;
  };

  it("lists them first, under Proposals, each as the preset it names and who proposes what, the presets under Presets", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")]);
    await show();
    expect(headings()).toEqual([]);
    let create!: ReturnType<typeof createFrom>;
    let update!: ReturnType<typeof updateFrom>;
    await act(async () => {
      create = createFrom("Rowan", "Reviewer", { skills: ["lint"] });
      update = updateFrom("Wren", "b", "Beta", { instructions: "Be brief." });
    });
    expect(headings()).toEqual(["Proposals", "Presets"]);
    expect(proposalRows().map((r) => r.dataset.proposalItem)).toEqual([create.id, update.id]);
    expect(proposalRow(create.id).textContent).toBe("ReviewerNew preset, proposed by Rowan");
    expect(proposalRow(update.id).textContent).toBe("BetaChanges proposed by Wren");
    // Over the presets in the list.
    expect(proposalRow(create.id).compareDocumentPosition(row("Alpha")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // None of them is a preset of the repo yet.
    expect(names()).toEqual(["Alpha", "Beta"]);
    // The page is still the chosen preset's.
    expect(editor()?.dataset.presetEditor).toBe("a");
    expect(pane()).toBeNull();
  });

  it("shows the card of the one picked on the right, in place of the page, and marks the row", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    let proposal!: ReturnType<typeof createFrom>;
    await act(async () => void (proposal = createFrom("Rowan", "Reviewer", { skills: ["lint"] })));
    await press(proposalRow(proposal.id));
    expect(pane()!.querySelector(`[data-proposal="${proposal.id}"]`)).not.toBeNull();
    expect(pane()!.textContent).toContain("Rowan proposes a new preset: Reviewer");
    expect(pane()!.querySelector("[data-proposal-reason]")!.textContent).toBe("Reviewer would help");
    expect(pane()!.querySelector("[data-proposal-apply]")).not.toBeNull();
    expect(pane()!.querySelector("[data-proposal-decline]")).not.toBeNull();
    expect(editor()).toBeNull();
    expect(proposalRow(proposal.id).getAttribute("aria-current")).toBe("true");
    expect(chosen()).toBeNull();
    // A preset picked brings its page back.
    await press(row("Alpha"));
    expect(editor()?.dataset.presetEditor).toBe("a");
    expect(pane()).toBeNull();
  });

  it("applies a new preset's proposal on Apply: the preset joins the list and the first preset shows again", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    let proposal!: ReturnType<typeof createFrom>;
    await act(async () => void (proposal = createFrom("Rowan", "Reviewer", { skills: ["lint"] })));
    await press(proposalRow(proposal.id));
    await press(pane()!.querySelector("[data-proposal-apply]")!);
    await vi.waitFor(() => expect(names()).toEqual(["Alpha", "Reviewer"]));
    await vi.waitFor(() => expect(saved().presets.map((p) => p.name)).toEqual(["Alpha", "Reviewer"]));
    expect(saved().presets[1].skills).toEqual(["lint"]);
    expect(proposalRows()).toEqual([]);
    expect(pane()).toBeNull();
    expect(chosen()?.dataset.preset).toBe("a");
    expect(editor()?.dataset.presetEditor).toBe("a");
    expect(headings()).toEqual([]);
  });

  it("applies a change to a preset on Apply, saving it", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")]);
    await show();
    let proposal!: ReturnType<typeof updateFrom>;
    await act(async () => void (proposal = updateFrom("Wren", "b", "Beta", { instructions: "Be brief." })));
    await press(proposalRow(proposal.id));
    expect(pane()!.textContent).toContain("Wren proposes changes to Beta");
    await press(pane()!.querySelector("[data-proposal-apply]")!);
    await vi.waitFor(() => expect(saved().presets[1].instructions).toBe("Be brief."));
    expect(proposalRows()).toEqual([]);
    expect(names()).toEqual(["Alpha", "Beta"]);
  });

  it("declines one on Decline: it goes from the list, nothing is saved, the first preset shows again", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    let proposal!: ReturnType<typeof createFrom>;
    await act(async () => void (proposal = createFrom("Rowan", "Reviewer")));
    const writes = settings.get(KEY);
    await press(proposalRow(proposal.id));
    await press(pane()!.querySelector("[data-proposal-decline]")!);
    await vi.waitFor(() => expect(proposalRows()).toEqual([]));
    expect(settings.get(KEY)).toBe(writes);
    expect(names()).toEqual(["Alpha"]);
    expect(editor()?.dataset.presetEditor).toBe("a");
    expect(pane()).toBeNull();
  });

  it("opens on its card when nothing else is there: no preset, no pickers, the first proposal on the page", async () => {
    await show();
    expect(host.querySelector("[data-presets-empty]")).not.toBeNull();
    let proposal!: ReturnType<typeof createFrom>;
    await act(async () => void (proposal = createFrom("Rowan", "Reviewer")));
    await vi.waitFor(() => expect(pane()?.querySelector(`[data-proposal="${proposal.id}"]`)).not.toBeNull());
    expect(host.querySelector("[data-presets-empty]")).toBeNull();
    expect(host.querySelector("[data-default-pickers]")).toBeNull();
    expect(headings()).toContain("Proposals");
    expect(newPresetButton()).not.toBeNull();
    expect(editor()).toBeNull();
    // Answered, the empty state is back.
    await press(pane()!.querySelector("[data-proposal-decline]")!);
    await vi.waitFor(() => expect(host.querySelector("[data-presets-empty]")).not.toBeNull());
  });

  it("lists only this project's", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    await act(async () => {
      const made = propose({ projectId: "other", agentId: "n", agentName: "Rowan", kind: "create", presetName: "Elsewhere", change: { name: "Elsewhere" }, reason: "r", sources: [] });
      expect("proposal" in made).toBe(true);
    });
    expect(proposalRows()).toEqual([]);
    expect(headings()).toEqual([]);
  });

  it("brings the card of the one a toast's Review named into the page, its title taking the keyboard once", async () => {
    const scroll = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    try {
      seed([preset("a", "Alpha")]);
      await show();
      let proposal!: ReturnType<typeof createFrom>;
      await act(async () => void (proposal = createFrom("Rowan", "Reviewer")));
      await act(async () => presetsIntentStore.setState({ intent: { kind: "proposal", projectId: PROJECT, proposalId: proposal.id } }));
      await vi.waitFor(() => expect(pane()?.querySelector(`[data-proposal="${proposal.id}"]`)).not.toBeNull());
      await vi.waitFor(() => expect(document.activeElement).toBe(pane()!.querySelector("h4")));
      expect(proposalRow(proposal.id).getAttribute("aria-current")).toBe("true");
      expect(presetsIntentStore.getState().intent).toBeNull();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});
