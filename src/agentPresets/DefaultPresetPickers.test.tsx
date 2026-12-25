// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toastError } from "@/lib/errorToast";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import AgentPresetsSection from "./AgentPresetsSection";
import { DefaultPresetPickers } from "./DefaultPresetPickers";
import { presetsIntentStore } from "./presetsIntentStore";
import { presetProposalsStore, propose, resetProposals } from "./proposals";
import { agentPresetsStore } from "./store";
import { presetsKey, type AgentPreset, type ProjectPresets } from "./types";

/**
 * The repo's two defaults, as plain pickers (`DefaultPresetPickers`): on their own in both layouts (stacked rows at the
 * foot of the Presets pop-up, one wrapping row in Settings' bar), in the Agent presets section, and the agents'
 * proposals the section lists beside them.
 */

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(async () => undefined) }));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
vi.mock("@/lib/errorToast", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/errorToast")>()), toastError: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PROJECT = "proj1";
const KEY = presetsKey(PROJECT);
const FOLDER = "D:/repo";

let host: HTMLDivElement;
let root: Root;
/** The database's settings, as the faked backend keeps them. */
let settings: Map<string, unknown>;
/** Set to make a save fail, as a full disk does. */
let saveFails: boolean;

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
/** The presets as the store holds them once read, without a read. */
const hold = (presets: AgentPreset[], defaultId: string | null = null, subagentDefaultId: string | null = null) =>
  agentPresetsStore.setState({ byProject: { [PROJECT]: { presets, defaultId, subagentDefaultId } }, status: { [PROJECT]: "ready" } });

beforeEach(() => {
  settings = new Map();
  saveFails = false;
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case "get_setting":
        return settings.get(a.key as string) ?? null;
      case "set_setting":
        if (saveFails) throw new Error("disk full");
        settings.set(a.key as string, structuredClone(a.value));
        return null;
      case "keep_setting":
        return null;
      case "claude_extensions":
        return { skills: [], plugins: [], mcp: [], agents: [] };
      case "subagent_extras":
        return { skills: [], mcpServers: [], plugins: [] };
      case "agent_models":
        return [];
      case "agent_preset_missing":
        return [];
      default:
        return undefined;
    }
  });
  vi.mocked(toastError).mockClear();
  projectsStore.setState({
    projects: [{ id: PROJECT, name: "Repo", path: FOLDER, position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }],
    activeId: PROJECT,
    view: "project",
  });
  workspacesStore.setState({ workspaces: [], activeId: null });
  agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
  presetsIntentStore.setState({ intent: null });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  clearMocks();
});

const press = (element: Element) => act(async () => void (element as HTMLElement).click());
const pickers = () => host.querySelector<HTMLElement>("[data-default-pickers]");
const label = (text: string) => [...host.querySelectorAll<HTMLLabelElement>("label")].find((l) => l.textContent === text);
/** The picker a label names, by the label's `for`. */
const control = (text: string) => {
  const l = label(text);
  return l ? host.querySelector<HTMLElement>(`[id="${l.htmlFor}"]`) : null;
};
const DEFAULT = "New agents start from";
const SUBAGENT = "Sub-agents with no preset start from";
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
const valueOf = (text: string) => control(text)?.textContent;

describe("the pickers on their own", () => {
  const renderPickers = (props: { inline?: boolean; className?: string; selectClassName?: string } = {}) => act(async () => root.render(<DefaultPresetPickers projectId={PROJECT} {...props} />));

  it("render nothing until the presets are read, then the two pickers", async () => {
    await renderPickers();
    expect(pickers()).toBeNull();
    agentPresetsStore.setState({ byProject: { [PROJECT]: { presets: [preset("a", "Alpha")], defaultId: null, subagentDefaultId: null } }, status: { [PROJECT]: "reading" as never } });
    await renderPickers();
    expect(pickers()).toBeNull();
    await act(async () => hold([preset("a", "Alpha")]));
    expect(pickers()).not.toBeNull();
    expect([...host.querySelectorAll("[data-default-picker]")].map((row) => (row as HTMLElement).dataset.defaultPicker)).toEqual(["default", "subagent"]);
  });

  it("render nothing in a repo with no preset", async () => {
    hold([]);
    await renderPickers();
    expect(pickers()).toBeNull();
    expect(host.innerHTML).toBe("");
  });

  it("are named in plain words, each the label of its own picker, with No preset for none", async () => {
    hold([preset("a", "Alpha"), preset("b", "Beta")]);
    await renderPickers();
    expect(pickers()!.getAttribute("role")).toBe("group");
    expect(pickers()!.getAttribute("aria-label")).toBe("Defaults of this project");
    expect([...host.querySelectorAll("label")].map((l) => l.textContent)).toEqual([DEFAULT, SUBAGENT]);
    expect(control(DEFAULT)).toBe(host.querySelector('[data-default-picker="default"] [role="combobox"]'));
    expect(control(SUBAGENT)).toBe(host.querySelector('[data-default-picker="subagent"] [role="combobox"]'));
    expect(valueOf(DEFAULT)).toBe("No preset");
    expect(valueOf(SUBAGENT)).toBe("No preset");
    // The short words of the old names are the list's marks, not these names.
    expect(host.textContent).not.toMatch(/None/);
    expect(label("Default")).toBeUndefined();
    expect(label("Sub-agents")).toBeUndefined();
  });

  it("show the default each holds, and follow the store when another surface sets it", async () => {
    hold([preset("a", "Alpha"), preset("b", "Beta")], "a", "b");
    await renderPickers();
    expect(valueOf(DEFAULT)).toBe("Alpha");
    expect(valueOf(SUBAGENT)).toBe("Beta");
    await act(async () => void (await agentPresetsStore.getState().setDefault(PROJECT, "b")));
    expect(valueOf(DEFAULT)).toBe("Beta");
  });

  it("keep the longer hints for a screen reader, tied to their pickers by aria-describedby, off the screen", async () => {
    hold([preset("a", "Alpha")]);
    await renderPickers();
    const hint = (text: string) => host.querySelector<HTMLElement>(`[id="${control(text)!.getAttribute("aria-describedby")}"]`)!;
    expect(hint(DEFAULT).textContent).toBe("New agents in this project start from it");
    expect(hint(SUBAGENT).textContent).toBe("Sub-agents opened with no preset start from it");
    for (const text of [DEFAULT, SUBAGENT]) expect(hint(text).className).toContain("sr-only");
    expect(hint(DEFAULT).id).not.toBe(hint(SUBAGENT).id);
  });

  it("stack as rows in the pop-up, the name at the left and its picker at the right", async () => {
    hold([preset("a", "Alpha")]);
    await renderPickers();
    expect(pickers()!.className).toContain("flex-col");
    expect(pickers()!.className).not.toContain("flex-wrap");
    for (const which of ["default", "subagent"]) {
      const row = host.querySelector<HTMLElement>(`[data-default-picker="${which}"]`)!;
      expect(row.className).toContain("justify-between");
      const name = row.querySelector("label")!;
      const select = row.querySelector('[role="combobox"]')!;
      expect(name.compareDocumentPosition(select) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("lay out in one wrapping row when inline, as Settings' bar has them", async () => {
    hold([preset("a", "Alpha")]);
    await renderPickers({ inline: true });
    expect(pickers()!.className).toContain("flex-wrap");
    expect(pickers()!.className).not.toContain("flex-col");
    for (const which of ["default", "subagent"]) {
      expect(host.querySelector<HTMLElement>(`[data-default-picker="${which}"]`)!.className).not.toContain("justify-between");
    }
    // The same two, in the same order and words.
    expect([...host.querySelectorAll("label")].map((l) => l.textContent)).toEqual([DEFAULT, SUBAGENT]);
  });

  it("take the caller's class on the group and on each select, w-44 unless it says otherwise", async () => {
    hold([preset("a", "Alpha")]);
    await renderPickers({ className: "my-bar" });
    expect(pickers()!.className).toContain("my-bar");
    expect(control(DEFAULT)!.className).toContain("w-44");
    await renderPickers({ selectClassName: "w-40" });
    expect(control(DEFAULT)!.className).toContain("w-40");
    expect(control(DEFAULT)!.className).not.toContain("w-44");
  });

  it("list every preset for Default, another CLI's as Name (CLI), and Claude's alone for Sub-agents", async () => {
    hold([preset("a", "Alpha"), preset("b", "Beta"), preset("c", "Codexy", { agent: "codex" })], "a", "b");
    await renderPickers();
    expect(await optionsOf(DEFAULT)).toEqual(["No preset", "Alpha", "Beta", "Codexy (Codex)"]);
    expect(await optionsOf(SUBAGENT)).toEqual(["No preset", "Alpha", "Beta"]);
  });

  it("keep another CLI's preset in Sub-agents' list when it already holds the mark, to be seen", async () => {
    hold([preset("a", "Alpha"), preset("c", "Codexy", { agent: "codex" })], null, "c");
    await renderPickers();
    expect(valueOf(SUBAGENT)).toBe("Codexy (Codex)");
    expect(await optionsOf(SUBAGENT)).toEqual(["No preset", "Alpha", "Codexy (Codex)"]);
  });

  it("set each default and save it, and No preset clears it", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")]);
    await agentPresetsStore.getState().load(PROJECT);
    await renderPickers();
    expect(valueOf(DEFAULT)).toBe("No preset");
    await pick(DEFAULT, "Beta");
    await vi.waitFor(() => expect(saved().defaultId).toBe("b"));
    expect(valueOf(DEFAULT)).toBe("Beta");
    await pick(SUBAGENT, "Alpha");
    await vi.waitFor(() => expect(saved().subagentDefaultId).toBe("a"));
    expect(agentPresetsStore.getState().byProject[PROJECT]).toMatchObject({ defaultId: "b", subagentDefaultId: "a" });
    await pick(DEFAULT, "No preset");
    await vi.waitFor(() => expect(saved().defaultId).toBeNull());
    expect(saved().subagentDefaultId).toBe("a");
    expect(valueOf(DEFAULT)).toBe("No preset");
  });

  it("say so in a toast when a default cannot be saved, and change nothing on disk", async () => {
    seed([preset("a", "Alpha")]);
    await agentPresetsStore.getState().load(PROJECT);
    await renderPickers();
    saveFails = true;
    await pick(DEFAULT, "Alpha");
    await vi.waitFor(() => expect(toastError).toHaveBeenCalledWith("Could not save the preset", expect.anything()));
    expect(saved().defaultId).toBeNull();
  });
});

async function showSection() {
  await act(async () => root.render(<AgentPresetsSection />));
  // Read: the list, or with none yet the one message and its two ways to make one.
  await vi.waitFor(() => expect(host.querySelector('ul[aria-label="Presets of this project"], [data-presets-empty]')).not.toBeNull());
}
/** The marks of a preset's row in the section's list. */
const marksOf = (name: string) => {
  const row = [...host.querySelectorAll<HTMLButtonElement>("button[data-preset]")].find((r) => r.querySelector("[data-row-name]")?.textContent === name)!;
  return [...row.querySelectorAll<HTMLElement>("[data-mark]")].map((m) => m.dataset.mark);
};

describe("the pickers in Settings' Agent presets section", () => {
  it("stand in a bar over the list and the page, in one row, each with its No preset, the marks kept in the list", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta"), preset("c", "Codexy", { agent: "codex" })], "a", "b");
    await showSection();
    expect(pickers()).not.toBeNull();
    // Over everything the section shows: a child of the section itself, before the list and its New preset….
    expect(pickers()!.parentElement!.hasAttribute("data-agent-presets")).toBe(true);
    expect(pickers()!.compareDocumentPosition(host.querySelector('ul[aria-label="Presets of this project"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(pickers()!.compareDocumentPosition(host.querySelector("button[data-new-preset]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(pickers()!.className).toContain("flex-wrap");
    expect(valueOf(DEFAULT)).toBe("Alpha");
    expect(valueOf(SUBAGENT)).toBe("Beta");
    expect(await optionsOf(DEFAULT)).toEqual(["No preset", "Alpha", "Beta", "Codexy (Codex)"]);
    // A sub-agent takes Claude's presets alone.
    expect(await optionsOf(SUBAGENT)).toEqual(["No preset", "Alpha", "Beta"]);
    expect(marksOf("Alpha")).toEqual(["default"]);
    expect(marksOf("Beta")).toEqual(["subagent"]);
  });

  it("set each default, and No preset clears it; the list's marks follow", async () => {
    seed([preset("a", "Alpha"), preset("b", "Beta")]);
    await showSection();
    expect(valueOf(DEFAULT)).toBe("No preset");
    await pick(DEFAULT, "Beta");
    await vi.waitFor(() => expect(saved().defaultId).toBe("b"));
    await vi.waitFor(() => expect(marksOf("Beta")).toEqual(["default"]));
    await pick(SUBAGENT, "Alpha");
    await vi.waitFor(() => expect(saved().subagentDefaultId).toBe("a"));
    await vi.waitFor(() => expect(marksOf("Alpha")).toEqual(["subagent"]));
    await pick(DEFAULT, "No preset");
    await vi.waitFor(() => expect(saved().defaultId).toBeNull());
    expect(marksOf("Beta")).toEqual([]);
  });

  it("are not shown in a repo with no presets", async () => {
    await showSection();
    expect(pickers()).toBeNull();
  });
});

describe("an agent's proposal", () => {
  beforeEach(() => resetProposals());
  const cards = () => [...host.querySelectorAll<HTMLElement>("[data-proposal]")];
  /** Proposals are rows of the list while there are any, under a heading of their own; a row shows its card on the right. */
  const proposalRows = () => [...host.querySelectorAll<HTMLElement>("[data-proposal-item]")];
  const openProposal = (at = 0) => press(proposalRows()[at]);
  const row = (field: string) => host.querySelector<HTMLElement>(`[data-proposal-row="${field}"]`);
  /** The name of a proposal row's field: the label before its value. */
  const nameOf = (field: string) => row(field)?.previousElementSibling?.textContent;

  it("shows a change field by field against the preset as it is, with the reason and sources; Apply saves it", async () => {
    seed([preset("a", "Alpha", { model: "sonnet", permission: "ask", skills: ["pdf", "old"], instructions: "Be brief." })]);
    await showSection();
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
    // A row appears in the list for it, under its own heading; the preset stays shown until it is chosen.
    expect(host.querySelector('section[aria-label="Proposals"]')).not.toBeNull();
    expect(proposalRows()).toHaveLength(1);
    expect(proposalRows()[0].textContent).toContain("Alpha");
    expect(proposalRows()[0].textContent).toContain("Changes proposed by Rowan");
    expect(cards()).toHaveLength(0);
    await openProposal();
    expect(cards()).toHaveLength(1);
    // The whole pane, scrolling by itself: not a strip squeezed over the editor.
    expect(cards()[0].closest("[data-proposal-pane]")!.className).not.toContain("max-h");
    expect(cards()[0].textContent).toContain("Rowan proposes changes to Alpha");
    expect(row("model")?.textContent).toContain("opus");
    expect(row("permission")?.querySelector("[data-proposal-looser]")).not.toBeNull();
    expect(row("skills")?.textContent).toContain("impeccable");
    expect(row("skills")?.textContent).toContain("old");
    // A carried server shows the command line it runs, word for word, and its env.
    expect(row("carried")?.textContent).toContain("npx @playwright/mcp@1 --headless");
    expect(row("carried")?.textContent).toContain("TOKEN=x");
    expect(row("instructions")).toBeNull();
    // A description it leaves as it is has no row.
    expect(row("description")).toBeNull();
    expect(cards()[0].querySelector("[data-proposal-reason]")?.textContent).toBe("Reviews need a browser.");
    expect(cards()[0].textContent).toContain("https://example.com/playwright");
    // Nothing is saved before the user applies it.
    expect(saved().presets[0].model).toBe("sonnet");
    await press(cards()[0].querySelector("[data-proposal-apply]")!);
    await vi.waitFor(() => expect(saved().presets[0]).toMatchObject({ model: "opus", permission: "work", skills: ["pdf", "impeccable"] }));
    await vi.waitFor(() => expect(cards()).toHaveLength(0));
    expect(presetProposalsStore.getState().proposals).toEqual([]);
    // The last one answered: its heading goes, and the presets show again.
    expect(proposalRows()).toHaveLength(0);
    expect(host.querySelector('section[aria-label="Proposals"]')).toBeNull();
    expect(host.querySelector('ul[aria-label="Presets of this project"]')).not.toBeNull();
  });

  it("re-diffs when the preset changes, and Decline drops it with nothing saved", async () => {
    seed([preset("a", "Alpha", { model: "sonnet" })]);
    await showSection();
    await agentPresetsStore.getState().load(PROJECT);
    await act(async () => void propose({ projectId: PROJECT, agentId: "rowan", agentName: "Rowan", kind: "update", presetId: "a", presetName: "Alpha", change: { model: "opus" }, reason: "Harder work.", sources: [] }));
    await openProposal();
    expect(row("model")).not.toBeNull();
    // The user sets the model themselves: the proposal has nothing left to change.
    await act(async () => void (await agentPresetsStore.getState().update(PROJECT, "a", { model: "opus" })));
    expect(row("model")).toBeNull();
    expect(cards()[0].querySelector("[data-proposal-nothing]")).not.toBeNull();
    expect(cards()[0].querySelector<HTMLButtonElement>("[data-proposal-apply]")!.disabled).toBe(true);
    await press(cards()[0].querySelector("[data-proposal-decline]")!);
    await vi.waitFor(() => expect(cards()).toHaveLength(0));
    expect(saved().presets[0].model).toBe("opus");
  });

  it("shows a new preset's fields, in a repo with none yet, and says a deleted preset is gone", async () => {
    await showSection();
    await agentPresetsStore.getState().load(PROJECT);
    await act(
      async () =>
        void propose({
          projectId: PROJECT,
          agentId: "rowan",
          agentName: "Rowan",
          kind: "create",
          presetName: "Tester",
          change: { name: "Tester", description: "Runs the tests on every change", effort: "low", instructions: "Run the tests." },
          reason: "Tests run often.",
          sources: [],
        }),
    );
    // With no preset to show, its card is what the right side shows.
    expect(proposalRows()[0].textContent).toContain("New preset, proposed by Rowan");
    expect(cards()[0].textContent).toContain("Rowan proposes a new preset: Tester");
    expect(row("name")?.textContent).toBe("Tester");
    expect(nameOf("description")).toBe("What it is for");
    expect(row("description")?.textContent).toBe("Runs the tests on every change");
    expect(row("agent")?.textContent).toBe("Claude");
    expect(row("instructions")?.textContent).toContain("Run the tests.");
    await press(cards()[0].querySelector("[data-proposal-apply]")!);
    await vi.waitFor(() => expect(saved().presets.map((p) => p.name)).toEqual(["Tester"]));
    expect(saved().presets[0].description).toBe("Runs the tests on every change");

    const id = saved().presets[0].id;
    await act(async () => void propose({ projectId: PROJECT, agentId: "rowan", agentName: "Rowan", kind: "update", presetId: id, presetName: "Tester", change: { effort: "high" }, reason: "More care.", sources: [] }));
    await openProposal();
    await act(async () => void (await agentPresetsStore.getState().delete(PROJECT, id)));
    expect(cards()[0].querySelector("[data-proposal-problem]")?.textContent).toContain("deleted");
    expect(cards()[0].querySelector<HTMLButtonElement>("[data-proposal-apply]")!.disabled).toBe(true);
  });

  it("shows a description's change as from none to the new line, Apply setting it, and a cleared one as to none, Apply dropping it", async () => {
    seed([preset("a", "Alpha")]);
    await showSection();
    await agentPresetsStore.getState().load(PROJECT);
    await act(async () => void propose({ projectId: PROJECT, agentId: "rowan", agentName: "Rowan", kind: "update", presetId: "a", presetName: "Alpha", change: { description: "Reviews pages at three sizes" }, reason: "It lists badly.", sources: [] }));
    await openProposal();
    expect(nameOf("description")).toBe("What it is for");
    expect(row("description")?.textContent).toContain("None");
    expect(row("description")?.textContent).toContain("Reviews pages at three sizes");
    expect(host.querySelectorAll("[data-proposal-row]")).toHaveLength(1);
    await press(cards()[0].querySelector("[data-proposal-apply]")!);
    await vi.waitFor(() => expect(saved().presets[0].description).toBe("Reviews pages at three sizes"));

    // Now cleared: the line it has is struck, and it ends as none.
    await act(async () => void propose({ projectId: PROJECT, agentId: "rowan", agentName: "Rowan", kind: "update", presetId: "a", presetName: "Alpha", change: { description: "" }, reason: "Say it in the instructions.", sources: [] }));
    await openProposal();
    expect(row("description")?.textContent).toContain("Reviews pages at three sizes");
    expect(row("description")?.textContent).toContain("None");
    await press(cards()[0].querySelector("[data-proposal-apply]")!);
    await vi.waitFor(() => expect("description" in saved().presets[0]).toBe(false));
  });

  it("is brought into view by the toast's Review", async () => {
    seed([preset("a", "Alpha")]);
    await showSection();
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
    // Its row in the list is the chosen one.
    expect(proposalRows()[0].getAttribute("aria-current")).toBe("true");
  });
});
