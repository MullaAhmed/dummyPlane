// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { ModelChoice } from "@/ipc/agentModels";
import type { AgentId } from "@/ipc/pty";
import { subagentSettingsStore } from "@/app/subagentSettings";
import { launchSettingsOf } from "@/nodes/terminal/launch";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { TerminalEdit } from "./TerminalEdit";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately" }, mutateElement: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
/** What `agent_models` answers: the models, or a refusal. */
let modelsAnswer: () => ModelChoice[] | Promise<ModelChoice[]>;
let modelCalls: unknown[];

const luna: ModelChoice = { id: "gpt-6-luna", label: "GPT-6-Luna", efforts: ["low", "medium", "high"], defaultEffort: "medium" };
const sol: ModelChoice = { id: "gpt-6.2-sol", label: "GPT-6.2-Sol", efforts: ["low", "medium", "high", "xhigh", "ultra"], defaultEffort: "low" };
const plain: ModelChoice = { id: "gpt-6-mini", label: "GPT-6-Mini", efforts: [], defaultEffort: null };

const terminal = (agent: AgentId, patch: Partial<TerminalPayload> = {}): TerminalPayload => ({
  title: "Batman · api",
  name: "Batman",
  agent,
  cwd: "D:/repo",
  shell: "default",
  command: "",
  ...patch,
});

beforeEach(() => {
  // Sub-agents open as terminals by default, which keeps Codex's own off (and Ultra with them): the tests that offer Ultra turn that off.
  subagentSettingsStore.setState({ terminals: false });
  modelCalls = [];
  modelsAnswer = () => [luna, sol, plain];
  mockIPC((cmd, args) => {
    if (cmd === "agent_models") {
      modelCalls.push(args);
      return modelsAnswer();
    }
    if (cmd === "subagent_extras") {
      return {
        skills: [
          { name: "deploy", description: "Ship it", on: true },
          { name: "review", on: false },
        ],
        mcpServers: [{ name: "dummyplane", on: true, locked: "own" }],
        plugins: [],
      };
    }
    return undefined;
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  subagentSettingsStore.setState({ terminals: true });
  await act(async () => root.unmount());
  host.remove();
  nodesStore.setState({ nodes: {} });
  clearMocks();
});

async function show(payload: TerminalPayload) {
  nodesStore.setState({ nodes: { t1: { workspaceId: "w1", kind: "terminal", payload } } });
  await act(async () => root.render(<TerminalEdit nodeId="t1" onFold={() => undefined} />));
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
}

const payloadOf = () => (nodesStore.getState().nodes.t1 as { payload: TerminalPayload }).payload;
const select = (label: string) => host.querySelector<HTMLButtonElement>(`button[role='combobox'][aria-label="${label}"], button[aria-haspopup='menu'][aria-label^="${label}:"]`);
const field = (label: string) => host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
const rows = () => [...host.querySelectorAll("label")].map((label) => label.textContent);
const slider = () => host.querySelector<HTMLElement>("[role='slider']");
const fold = () => host.querySelector<HTMLButtonElement>("[data-not-on] button");
const foldRows = () => [...host.querySelectorAll("[data-not-on-feature]")].map((row) => row.textContent);
const restartNow = () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Restart now");

async function optionsOf(label: string): Promise<string[]> {
  await act(async () => {
    select(label)!.focus();
    select(label)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  const options = [...document.body.querySelectorAll<HTMLElement>("[role='option'], [role='menuitemradio']")].map((o) => o.textContent ?? "");
  await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  return options;
}

async function pick(label: string, option: string) {
  const scrollIntoView = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = () => undefined;
  try {
    await act(async () => {
      select(label)!.focus();
      select(label)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    const found = [...document.body.querySelectorAll<HTMLElement>("[role='option'], [role='menuitemradio']")].find((o) => o.textContent === option)!;
    await act(async () => {
      found.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType: "mouse", button: 0 }));
      found.click();
    });
  } finally {
    Element.prototype.scrollIntoView = scrollIntoView;
  }
}

async function typeInto(input: HTMLInputElement, value: string) {
  await act(async () => {
    input.focus();
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => input.blur());
}

describe("a Codex terminal's skills, plugins and MCP servers", () => {
  const tabs = () => [...host.querySelectorAll("[role='tab']")].map((tab) => tab.textContent);
  const tab = (name: string) => [...host.querySelectorAll<HTMLElement>("[role='tab']")].find((t) => t.textContent === name)!;
  const open = async (name: string) => {
    await act(async () => {
      tab(name).dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      tab(name).focus();
      tab(name).click();
    });
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
  };
  const rowsOf = () => [...host.querySelectorAll("[data-extension]")].map((row) => row.getAttribute("data-extension"));
  const box = (name: string) => host.querySelector<HTMLElement>(`[data-extension="${name}"] [role="switch"]`)!;

  it("has tabs for them and none for subagents, which are Claude's", async () => {
    await show(terminal("codex"));
    expect(tabs()).toEqual(["General", "Skills", "Plugins", "MCP"]);
  });

  it("lists what Codex finds, on as Codex has it, and keeps dummyPlane's own server fixed on", async () => {
    await show(terminal("codex"));
    await open("Skills");
    expect(rowsOf()).toEqual(["deploy", "review"]);
    expect(box("deploy").getAttribute("aria-checked")).toBe("true");
    expect(box("review").getAttribute("aria-checked")).toBe("false");
    expect(host.textContent).toContain("Following its CLI's own settings");
    await open("MCP");
    expect(rowsOf()).toEqual(["dummyplane"]);
    expect(box("dummyplane").hasAttribute("disabled") || box("dummyplane").getAttribute("aria-disabled") === "true").toBe(true);
  });

  it("stores the names left on as this terminal's pick, kind by kind, and goes back to Codex's own", async () => {
    await show(terminal("codex"));
    await open("Skills");
    await act(async () => box("review").click());
    expect(payloadOf().extras).toEqual({ skills: ["deploy", "review"] });
    await act(async () => box("deploy").click());
    expect(payloadOf().extras).toEqual({ skills: ["review"] });
    expect(host.textContent).toContain("Chosen for this agent");
    const reset = [...host.querySelectorAll("button")].find((b) => b.textContent === "Back to its CLI's own settings")!;
    await act(async () => reset.click());
    expect(payloadOf().extras).toBeUndefined();
  });

  it("is not offered a Gemini terminal, whose per-session pick is not built", async () => {
    await show(terminal("gemini"));
    expect(tabs()).toEqual([]);
  });
});

describe("the General rows follow the capability table", () => {
  it("shows a Codex terminal its Model, Effort and Permissions, and no Account", async () => {
    await show(terminal("codex"));
    expect(rows()).toEqual(expect.arrayContaining(["Model", "Effort", "Permissions", "Folder", "Shell"]));
    expect(rows()).not.toContain("Account");
    expect(host.querySelector("button[aria-label='Remote Control']")).toBeNull();
    // Without a model chosen, its own pick; none of Claude's names.
    expect(select("Model")!.textContent).toBe("Codex's own model");
    expect(select("Permissions")!.textContent).toBe("Codex's settings");
    expect(await optionsOf("Permissions")).toEqual(["Codex's settings", "Ask first", "Edit files", "Edit and run"]);
  });

  it("shows a Gemini terminal a Model name and Permissions, and no Effort: its effort is its settings' only", async () => {
    await show(terminal("gemini"));
    expect(rows()).toEqual(expect.arrayContaining(["Model", "Permissions"]));
    expect(rows()).not.toContain("Effort");
    expect(field("Model")).not.toBeNull();
    expect(select("Permissions")!.textContent).toBe("Gemini's settings");
    // Its models are not listed: nothing asks for them.
    expect(modelCalls).toEqual([]);
  });

  it("shows a Grok Build terminal its Model name, Effort and Permissions: its mode flag takes Edits too", async () => {
    await show(terminal("grok"));
    expect(rows()).toEqual(expect.arrayContaining(["Model", "Effort", "Permissions"]));
    expect(await optionsOf("Permissions")).toEqual(["Grok Build's settings", "Ask first", "Edit files", "Edit and run"]);
  });

  it("shows no launch setting on a Shell, a Custom command or an Ollama chat", async () => {
    for (const agent of ["shell", "custom", "ollama", "aider"] as const) {
      await show(terminal(agent, agent === "ollama" ? { ollama: { model: "llama3", mode: "chat" } } : {}));
      expect(rows(), agent).not.toEqual(expect.arrayContaining(["Model"]));
      expect(rows(), agent).not.toContain("Permissions");
      expect(rows(), agent).not.toContain("Effort");
    }
  });

  it("leaves a preset's words to a terminal a preset applies to: a CLI with none never says it", async () => {
    await show(terminal("aider", { presetId: "p1", permission: undefined }));
    expect(host.textContent).not.toContain("preset");
    expect(host.querySelector("[data-preset]")).toBeNull();
  });

  it("keeps Claude's own rows and tabs, and its list of models built in", async () => {
    await show(terminal("claude"));
    expect(rows()).toEqual(expect.arrayContaining(["Model", "Effort", "Permissions"]));
    expect(select("Model")!.textContent).toMatch(/model/i);
    expect(host.querySelectorAll("[role='tab']")).toHaveLength(5);
    expect(modelCalls).toEqual([]);
  });
});

describe("a Codex terminal's models", () => {
  it("lists the CLI's own models, read in the terminal's folder, and stores the one chosen", async () => {
    await show(terminal("codex"));
    expect(modelCalls).toEqual([{ agent: "codex", cwd: "D:/repo" }]);
    expect(await optionsOf("Model")).toEqual(["Codex's own model", "GPT-6-Luna", "GPT-6.2-Sol", "GPT-6-Mini"]);
    await pick("Model", "GPT-6.2-Sol");
    expect(payloadOf().model).toBe("gpt-6.2-sol");
    await pick("Model", "Codex's own model");
    expect(payloadOf().model).toBeUndefined();
  });

  it("slides over the levels of the model chosen, those Codex's catalog gives and this app knows", async () => {
    await show(terminal("codex", { model: "gpt-6-luna" }));
    // Low, medium, high: three stops after Auto.
    expect(slider()!.getAttribute("aria-valuemax")).toBe("3");
    await act(async () => nodesStore.getState().update("t1", { model: "gpt-6.2-sol" }));
    // Low, medium, high, xhigh and Codex's "ultra", which the Rust side takes too.
    expect(slider()!.getAttribute("aria-valuemax")).toBe("5");
  });

  it("stops a Fleet's and a Manager's slider before ultra, which hands work to the Codex sub-agents they keep off, and says why", async () => {
    await show(terminal("codex", { model: "gpt-6.2-sol", role: "orchestrator", effort: "ultra" }));
    // Low, medium, high, xhigh: four stops after Auto, the stored ultra read as Auto.
    expect(slider()!.getAttribute("aria-valuemax")).toBe("4");
    expect(slider()!.getAttribute("aria-valuenow")).toBe("0");
    expect(host.querySelector("[data-ultra-off]")!.textContent).toMatch(/No Ultra/);
    await act(async () => nodesStore.getState().update("t1", { role: "manager" }));
    expect(slider()!.getAttribute("aria-valuemax")).toBe("4");
    await act(async () => nodesStore.getState().update("t1", { role: undefined }));
    expect(slider()!.getAttribute("aria-valuemax")).toBe("5");
    expect(host.querySelector("[data-ultra-off]")).toBeNull();
    // An agent's own session loses it while sub-agents open as terminals, and gets it back when they do not.
    await act(async () => subagentSettingsStore.setState({ terminals: true }));
    expect(slider()!.getAttribute("aria-valuemax")).toBe("4");
    expect(host.querySelector("[data-ultra-off]")).not.toBeNull();
    await act(async () => subagentSettingsStore.setState({ terminals: false }));
    // A model without ultra has nothing to explain.
    await act(async () => nodesStore.getState().update("t1", { model: "gpt-6-luna", role: "manager", effort: undefined }));
    expect(host.querySelector("[data-ultra-off]")).toBeNull();
  });

  it("says a model takes no choice of effort, and asks for a model while none suits every model", async () => {
    await show(terminal("codex", { model: "gpt-6-mini" }));
    expect(slider()).toBeNull();
    expect(host.querySelector("[data-effort-none]")!.textContent).toBe("This model takes no choice of effort");
    await act(async () => nodesStore.getState().update("t1", { model: undefined }));
    expect(host.querySelector("[data-effort-none]")!.textContent).toBe("Choose a model: each one takes its own levels");
  });

  it("offers the levels every model takes while none is chosen", async () => {
    modelsAnswer = () => [luna, sol];
    await show(terminal("codex"));
    expect(slider()!.getAttribute("aria-valuemax")).toBe("3");
  });

  it("drops the effort a new model does not take, and keeps one it does", async () => {
    await show(terminal("codex", { model: "gpt-6.2-sol", effort: "xhigh" }));
    await pick("Model", "GPT-6-Luna");
    expect(payloadOf()).toMatchObject({ model: "gpt-6-luna" });
    expect(payloadOf().effort).toBeUndefined();
    await act(async () => nodesStore.getState().update("t1", { effort: "high" }));
    await pick("Model", "GPT-6.2-Sol");
    expect(payloadOf()).toMatchObject({ model: "gpt-6.2-sol", effort: "high" });
  });

  it("says its models are on their way, then offers them", async () => {
    let release: (models: ModelChoice[]) => void = () => undefined;
    modelsAnswer = () => new Promise<ModelChoice[]>((resolve) => (release = resolve));
    nodesStore.setState({ nodes: { t1: { workspaceId: "w1", kind: "terminal", payload: terminal("codex") } } });
    await act(async () => root.render(<TerminalEdit nodeId="t1" onFold={() => undefined} />));
    expect(host.textContent).toContain("Reading its models…");
    expect(select("Model")).toBeNull();
    await act(async () => release([luna]));
    expect(host.textContent).not.toContain("Reading its models…");
    expect(select("Model")).not.toBeNull();
  });

  it("takes a typed name, and shows no effort row, when the CLI lists no model at all", async () => {
    modelsAnswer = () => [];
    await show(terminal("codex", { effort: "high" }));
    expect(select("Model")).toBeNull();
    expect(field("Model")).not.toBeNull();
    expect(host.querySelector("[data-models-error]")).toBeNull();
    expect(rows()).not.toContain("Effort");
  });

  it("falls back to the typed name, with the refusal as one line, when the list cannot be read; and shows no effort row", async () => {
    modelsAnswer = () => Promise.reject({ kind: "io", message: "codex is not installed\nsecond line" });
    await show(terminal("codex"));
    expect(select("Model")).toBeNull();
    expect(field("Model")).not.toBeNull();
    expect(host.querySelector("[data-models-error]")!.textContent).toBe("Could not read its models: codex is not installed");
    expect(rows()).not.toContain("Effort");
    await typeInto(field("Model")!, "gpt-6-luna");
    expect(payloadOf().model).toBe("gpt-6-luna");
  });
});

describe("a model typed by name (Gemini, Grok Build)", () => {
  it("saves a name its CLI would take, trimmed, and clears it when emptied", async () => {
    await show(terminal("gemini"));
    expect(field("Model")!.placeholder).toBe("Gemini's own model");
    await typeInto(field("Model")!, "  gemini-3-pro  ");
    expect(payloadOf().model).toBe("gemini-3-pro");
    await typeInto(field("Model")!, "");
    expect(payloadOf().model).toBeUndefined();
  });

  it("refuses a name the launch would refuse, and says so, saving nothing", async () => {
    await show(terminal("grok", { model: "grok-4" }));
    for (const bad of ["-m evil", "a b", "x".repeat(129), "opus", "claude-sonnet-5-6"]) {
      await typeInto(field("Model")!, bad);
      expect(payloadOf().model, bad).toBe("grok-4");
      expect(host.querySelector("[role='alert']")!.textContent, bad).toContain("Not a name its CLI takes");
      expect(field("Model")!.getAttribute("aria-invalid"), bad).toBe("true");
    }
    await typeInto(field("Model")!, "grok-4[1m]");
    expect(payloadOf().model).toBe("grok-4[1m]");
    expect(host.querySelector("[role='alert']")).toBeNull();
  });
});

describe("a change to what its CLI takes offers the restart", () => {
  it("offers it on a running Codex terminal once its model changes", async () => {
    const { terminalStatusStore } = await import("@/store/terminalStatus");
    terminalStatusStore.getState().set("t1", { state: "running" });
    const payload = terminal("codex");
    await show({ ...payload, launched: launchSettingsOf(payload) });
    expect(restartNow()).toBeUndefined();
    await pick("Model", "GPT-6-Luna");
    expect(restartNow()).toBeDefined();
    terminalStatusStore.getState().set("t1", { state: "stopped" });
  });

  it("offers it on a running Gemini terminal once its permission changes", async () => {
    const { terminalStatusStore } = await import("@/store/terminalStatus");
    terminalStatusStore.getState().set("t1", { state: "running" });
    const payload = terminal("gemini");
    await show({ ...payload, launched: launchSettingsOf(payload) });
    await pick("Permissions", "Edit files");
    expect(payloadOf().permission).toBe("edits");
    expect(restartNow()).toBeDefined();
    terminalStatusStore.getState().set("t1", { state: "stopped" });
  });
});

describe("the fold of what the CLI does not do", () => {
  it("ends the panel, collapsed, named for the CLI, and replaces the note about Claude", async () => {
    await show(terminal("codex"));
    expect(fold()!.textContent).toBe("Not on Codex");
    expect(fold()!.getAttribute("aria-expanded")).toBe("false");
    expect(foldRows()).toEqual([]);
    expect(host.textContent).not.toContain("can be chosen for Claude terminals");
    // The last thing in the panel.
    expect(host.querySelector("[data-not-on]")!.nextElementSibling).toBeNull();
  });

  it("lists what Codex lacks: not yet where it can be built, a reason where it cannot", async () => {
    await show(terminal("codex"));
    await act(async () => fold()!.click());
    expect(fold()!.getAttribute("aria-expanded")).toBe("true");
    expect(foldRows()).toEqual([
      "Remote Control: Not yet on Codex",
      "Delete protection: Not yet on Codex",
    ]);
    await act(async () => fold()!.click());
    expect(foldRows()).toEqual([]);
  });

  it("gives a limit its reason, in the table's words", async () => {
    await show(terminal("gemini"));
    await act(async () => fold()!.click());
    expect(foldRows()).toEqual(
      expect.arrayContaining(["Effort: set in Gemini's settings only", "Remote Control: Gemini has no follow-from-another-device feature", "Skills, plugins, MCP servers: Not yet on Gemini"]),
    );
    // Its usage is read now (its tokens, from its session file): no longer a row of the fold.
    expect(foldRows().join("\n")).not.toContain("Usage");
    // Another terminal, another panel: its fold starts shut.
    await act(async () => root.render(null));
    await show(terminal("aider"));
    await act(async () => fold()!.click());
    expect(foldRows()).toContain("Skills, plugins, MCP servers: Aider takes no skills, plugins or MCP servers");
    expect(foldRows()).toContain("Remote Control: Aider has none");
  });

  it("lists what a Grok Build has not yet, and no longer its Permissions nor Effort", async () => {
    await show(terminal("grok"));
    await act(async () => fold()!.click());
    // Skills, plugins and MCP servers are a limit now: its documentation lists no per-launch switch for them.
    expect(foldRows()).toEqual(expect.arrayContaining(["Remote Control: Not yet on Grok Build", "Skills, plugins, MCP servers: Grok Build has no per-launch switch for skills, plugins or MCP servers in its documentation: they follow its settings"]));
    expect(foldRows().join("\n")).not.toMatch(/Effort|Permissions/);
  });

  it("is not there for Claude, which does it all, nor for a bare terminal", async () => {
    for (const agent of ["claude", "shell", "custom"] as const) {
      await show(terminal(agent));
      expect(host.querySelector("[data-not-on]"), agent).toBeNull();
    }
  });
});
