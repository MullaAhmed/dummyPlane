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
import { presetProposalsStore, propose, resetProposals } from "./proposals";
import { agentPresetsStore } from "./store";
import type { AgentPresetTemplate } from "./templates";
import { presetsKey, type AgentPreset, type PresetMissing, type ProjectPresets } from "./types";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(async () => undefined) }));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));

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


const press = (element: Element) => act(async () => void (element as HTMLElement).click());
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
const pickers = () => host.querySelector<HTMLElement>("[data-default-pickers]");
const valueOf = (text: string) => control(text)?.textContent;
const marksOf = (name: string) => {
  const row = [...host.querySelectorAll<HTMLButtonElement>("button[data-preset]")].find((r) => r.querySelector("span[title]")?.textContent === name)!;
  return [...row.querySelectorAll<HTMLElement>("[data-mark]")].map((m) => m.dataset.mark);
};

describe("the default pickers", () => {
  it("sit at the top of the section, in its tabs' row, each with its None, the marks kept in the list", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta"), preset("c", "Codexy", { agent: "codex" })], "a", "b");
    await show();
    expect(pickers()).not.toBeNull();
    // In the row of the section's tabs, over the list: in reach from every tab.
    expect(pickers()!.closest("[data-section-tabs]")).not.toBeNull();
    expect(pickers()!.compareDocumentPosition(host.querySelector('ul[aria-label="Presets of this repo"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(valueOf("Default")).toBe("Alpha");
    expect(valueOf("Sub-agents")).toBe("Beta");
    expect(await optionsOf("Default")).toEqual(["None", "Alpha", "Beta", "Codexy (Codex)"]);
    // A sub-agent takes Claude's presets alone.
    expect(await optionsOf("Sub-agents")).toEqual(["None", "Alpha", "Beta"]);
    expect(marksOf("Alpha")).toEqual(["default"]);
    expect(marksOf("Beta")).toEqual(["subagent"]);
  });

  it("set each default, and None clears it; the list's marks follow", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")]);
    await show();
    expect(valueOf("Default")).toBe("None");
    await pick("Default", "Beta");
    await vi.waitFor(() => expect(saved().defaultId).toBe("b"));
    await vi.waitFor(() => expect(marksOf("Beta")).toEqual(["default"]));
    await pick("Sub-agents", "Alpha");
    await vi.waitFor(() => expect(saved().subagentDefaultId).toBe("a"));
    await pick("Default", "None");
    await vi.waitFor(() => expect(saved().defaultId).toBeNull());
    expect(marksOf("Beta")).toEqual([]);
  });

  it("are not shown in a repo with no presets", async () => {
    await show();
    expect(pickers()).toBeNull();
  });
});

describe("an agent's proposal", () => {
  beforeEach(() => resetProposals());
  const cards = () => [...host.querySelectorAll<HTMLElement>("[data-proposal]")];
  /** The proposals have a tab of their own, shown while there is any: the whole pane, not a strip over the editor. */
  const openProposals = () => press(host.querySelector<HTMLElement>('[data-section-tab="proposals"]')!);
  const row = (field: string) => host.querySelector<HTMLElement>(`[data-proposal-row="${field}"]`);

  it("shows a change field by field against the preset as it is, with the reason and sources; Apply saves it", async () => {
    seed([preset("a", "Alpha", { model: "sonnet", permission: "ask", skills: ["pdf", "old"], instructions: "Be brief." })]);
    await show();
    await agentPresetsStore.getState().load(PROJECT);
    await act(async () => {
      propose({
        projectId: PROJECT,
        agentId: "rowan",
        agentName: "Rowan",
        kind: "update",
        presetId: "a",
        presetName: "Alpha",
        change: { model: "opus", permission: "work", skills: ["pdf", "impeccable"], carriedMcpServers: [{ name: "playwright", command: "npx", args: ["@playwright/mcp@1", "--headless"], env: { TOKEN: "x" } }] },
        reason: "Reviews need a browser.",
        sources: ["https://example.com/playwright"],
      });
    });
    // A tab appears for it, with its count; nothing is squeezed over the editor.
    expect(host.querySelector('[data-section-tab="proposals"]')?.textContent).toBe("Proposals1");
    expect(cards()).toHaveLength(0);
    await openProposals();
    expect(cards()).toHaveLength(1);
    expect(cards()[0].closest("[data-preset-proposals]")!.className).not.toContain("max-h");
    expect(cards()[0].textContent).toContain("Rowan proposes changes to Alpha");
    expect(row("model")?.textContent).toContain("opus");
    expect(row("permission")?.querySelector("[data-proposal-looser]")).not.toBeNull();
    expect(row("skills")?.textContent).toContain("impeccable");
    expect(row("skills")?.textContent).toContain("old");
    // A carried server shows the command line it runs, word for word, and its env.
    expect(row("carried")?.textContent).toContain("npx @playwright/mcp@1 --headless");
    expect(row("carried")?.textContent).toContain("TOKEN=x");
    expect(row("instructions")).toBeNull();
    expect(cards()[0].querySelector("[data-proposal-reason]")?.textContent).toBe("Reviews need a browser.");
    expect(cards()[0].textContent).toContain("https://example.com/playwright");
    // Nothing is saved before the user applies it.
    expect(saved().presets[0].model).toBe("sonnet");
    await press(cards()[0].querySelector("[data-proposal-apply]")!);
    await vi.waitFor(() => expect(saved().presets[0]).toMatchObject({ model: "opus", permission: "work", skills: ["pdf", "impeccable"] }));
    await vi.waitFor(() => expect(cards()).toHaveLength(0));
    expect(presetProposalsStore.getState().proposals).toEqual([]);
    // The last one answered: its tab goes, and the presets show again.
    expect(host.querySelector('[data-section-tab="proposals"]')).toBeNull();
    expect(host.querySelector('ul[aria-label="Presets of this repo"]')).not.toBeNull();
  });

  it("re-diffs when the preset changes, and Decline drops it with nothing saved", async () => {
    seed([preset("a", "Alpha", { model: "sonnet" })]);
    await show();
    await agentPresetsStore.getState().load(PROJECT);
    await act(async () => void propose({ projectId: PROJECT, agentId: "rowan", agentName: "Rowan", kind: "update", presetId: "a", presetName: "Alpha", change: { model: "opus" }, reason: "Harder work.", sources: [] }));
    await openProposals();
    expect(row("model")).not.toBeNull();
    // The user sets the model themselves: the proposal has nothing left to change.
    await act(async () => void (await agentPresetsStore.getState().update(PROJECT, "a", { model: "opus" })));
    expect(row("model")).toBeNull();
    expect(cards()[0].querySelector("[data-proposal-nothing]")).not.toBeNull();
    expect(cards()[0].querySelector<HTMLButtonElement>("[data-proposal-apply]")!.disabled).toBe(true);
    await press(cards()[0].querySelector("[data-proposal-decline]")!);
    await vi.waitFor(() => expect(cards()).toHaveLength(0));
  });

  it("shows a new preset's fields, in a repo with none yet, and says a deleted preset is gone", async () => {
    await show();
    await agentPresetsStore.getState().load(PROJECT);
    await act(async () => void propose({ projectId: PROJECT, agentId: "rowan", agentName: "Rowan", kind: "create", presetName: "Tester", change: { name: "Tester", effort: "low", instructions: "Run the tests." }, reason: "Tests run often.", sources: [] }));
    await openProposals();
    expect(cards()[0].textContent).toContain("Rowan proposes a new preset: Tester");
    expect(row("name")?.textContent).toBe("Tester");
    expect(row("agent")?.textContent).toBe("Claude");
    expect(row("instructions")?.textContent).toContain("Run the tests.");
    await press(cards()[0].querySelector("[data-proposal-apply]")!);
    await vi.waitFor(() => expect(saved().presets.map((p) => p.name)).toEqual(["Tester"]));

    const id = saved().presets[0].id;
    await act(async () => void propose({ projectId: PROJECT, agentId: "rowan", agentName: "Rowan", kind: "update", presetId: id, presetName: "Tester", change: { effort: "high" }, reason: "More care.", sources: [] }));
    await openProposals();
    await act(async () => void (await agentPresetsStore.getState().delete(PROJECT, id)));
    expect(cards()[0].querySelector("[data-proposal-problem]")?.textContent).toContain("deleted");
    expect(cards()[0].querySelector<HTMLButtonElement>("[data-proposal-apply]")!.disabled).toBe(true);
  });

  it("is brought into view by the toast's Review", async () => {
    seed([preset("a", "Alpha")]);
    await show();
    await agentPresetsStore.getState().load(PROJECT);
    let id = "";
    await act(async () => {
      const made = propose({ projectId: PROJECT, agentId: "rowan", agentName: "Rowan", kind: "update", presetId: "a", presetName: "Alpha", change: { effort: "high" }, reason: "More care.", sources: [] });
      if ("proposal" in made) id = made.proposal.id;
    });
    const scrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = () => undefined;
    try {
      await act(async () => presetsIntentStore.setState({ intent: { kind: "proposal", projectId: PROJECT, proposalId: id } }));
    } finally {
      Element.prototype.scrollIntoView = scrollIntoView;
    }
    expect(document.activeElement?.closest("[data-proposal]")?.getAttribute("data-proposal")).toBe(id);
    expect(presetsIntentStore.getState().intent).toBeNull();
  });
});
