// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { agentPresetsStore } from "@/agentPresets/store";
import { AGENT_PRESET_TEMPLATES } from "@/agentPresets/templates";
import { presetsKey, type AgentPreset } from "@/agentPresets/types";
import { answerConfirm } from "@/components/confirm";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { projectsStore } from "@/store/projects";
import FleetTypesSection from "./FleetTypesSection";
import { fleetTypesStore } from "./store";
import { fleetTypesKey, GENERIC_SWITCHES, type FleetPhase, type FleetRole, type FleetType, type FleetTypeTemplate, type ProjectFleetTypes } from "./types";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("sonner", async (importOriginal) => {
  const original = await importOriginal<typeof import("sonner")>();
  return { ...original, toast: Object.assign(vi.fn(), original.toast, { success: vi.fn() }) };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PROJECT = "proj1";
const KEY = fleetTypesKey(PROJECT);

let host: HTMLDivElement;
let root: Root;
/** The database's settings, as the faked backend keeps them. */
let settings: Map<string, unknown>;

const role = (name: string, patch: Partial<FleetRole> = {}): FleetRole => ({ name, description: "", presetId: null, level: null, maxAtOnce: null, isolation: "own", ...patch });
const phase = (title: string, patch: Partial<FleetPhase> = {}): FleetPhase => ({ title, goal: "", roles: [], gate: "", ...patch });
const type = (id: string, name: string, patch: Partial<FleetType> = {}): FleetType => ({
  id,
  name,
  description: "",
  playbook: "",
  roles: [],
  phases: [],
  switches: { ...GENERIC_SWITCHES },
  maxActive: null,
  reportsFolder: "",
  scratchFolder: "",
  templateId: null,
  ...patch,
});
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

/** Saves types under the project's key, as an earlier run of the app did. */
const seed = (types: FleetType[]) => settings.set(KEY, { types } satisfies ProjectFleetTypes);
const seedPresets = (presets: AgentPreset[]) => settings.set(presetsKey(PROJECT), { presets, defaultId: null, subagentDefaultId: null });
const saved = () => settings.get(KEY) as ProjectFleetTypes;
const savedType = (id: string) => saved().types.find((t) => t.id === id)!;

beforeEach(() => {
  settings = new Map();
  vi.mocked(toast).mockClear();
  vi.mocked(toast.success).mockClear();
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case "get_setting":
        return settings.get(a.key as string) ?? null;
      case "set_setting":
        settings.set(a.key as string, structuredClone(a.value));
        return null;
      // The section's Fleet agent row asks which CLIs are on this PC.
      case "list_agents":
      case "list_shells":
        return [];
      default:
        return null;
    }
  });
  projectsStore.setState({
    projects: [{ id: PROJECT, name: "Repo", path: "D:/repo", position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }],
    activeId: PROJECT,
    view: "project",
  });
  agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
  fleetTypesStore.setState({ byProject: {}, status: {} });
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

async function show(templates?: readonly FleetTypeTemplate[]) {
  await act(async () =>
    root.render(
      <>
        <FleetTypesSection templates={templates} />
        <ConfirmDialog />
      </>,
    ),
  );
  await vi.waitFor(() => expect(host.querySelector('[data-kit-rows]')).not.toBeNull());
}

const rows = () => [...host.querySelectorAll<HTMLButtonElement>("button[data-fleet-type]")];
/** A row's name: its own span of the page's list row, before its mark and its summary. */
const rowName = (row: Element) => row.querySelector("[data-row-name]")?.textContent;
const names = () => rows().map(rowName);
const chosen = () => host.querySelector<HTMLButtonElement>('button[data-fleet-type][aria-current="true"]');
const editor = () => host.querySelector<HTMLElement>("[data-fleet-type-editor]");
const row = (name: string) => rows().find((r) => rowName(r) === name)!;
const press = (element: Element) => act(async () => void (element as HTMLElement).click());
const byLabel = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const newTypeButton = () => host.querySelector<HTMLButtonElement>("[data-new-fleet-type]")!;

/** Types `text` into a field as React reads it, then leaves the field: what saves it. */
async function typeAndLeave(field: HTMLInputElement | HTMLTextAreaElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    field.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
}
const input = (selector: string) => host.querySelector<HTMLInputElement>(`${selector} input`)!;
const textarea = (selector: string) => host.querySelector<HTMLTextAreaElement>(`${selector} textarea`)!;

/** A select's trigger inside `scope`, and its options, opened with the keyboard as a user does. */
const combo = (scope: string) => host.querySelector<HTMLButtonElement>(`${scope} button[role="combobox"]`)!;
async function optionsOf(scope: string): Promise<string[]> {
  await act(async () => {
    combo(scope).focus();
    combo(scope).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  const options = [...document.body.querySelectorAll<HTMLElement>("[role='option']")].map((o) => o.textContent ?? "");
  await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  return options;
}
async function pick(scope: string, option: string) {
  // Radix scrolls the chosen option into view; happy-dom has no layout to do it with.
  const scrollIntoView = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = () => undefined;
  try {
    await act(async () => {
      combo(scope).focus();
      combo(scope).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    const found = [...document.body.querySelectorAll<HTMLElement>("[role='option']")].find((o) => o.textContent === option)!;
    await act(async () => {
      found.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType: "mouse", button: 0 }));
      found.click();
    });
  } finally {
    Element.prototype.scrollIntoView = scrollIntoView;
  }
}

const preview = () => host.querySelector<HTMLElement>("[data-template-preview]");
const templateRow = (id: string) => host.querySelector<HTMLButtonElement>(`button[data-template="${id}"]`)!;
const groupsShown = () => [...host.querySelectorAll<HTMLElement>("[data-kit-group]")].map((group) => group.getAttribute("aria-label"));
/** Adds a template from its page. */
async function addTemplate(id: string) {
  await press(templateRow(id));
  await press(preview()!.querySelector("[data-template-add]")!);
}

describe("the list", () => {
  it("shows the repo's types in their order, the first one chosen and edited, then Generic, built in, then the templates", async () => {
    seed([type("a", "Design audit", { roles: [role("Auditor")], phases: [phase("Audit"), phase("Summary")] }), type("b", "Bug sweep"), type("c", "Port", { description: "Moves a module" })]);
    await show();
    expect(names()).toEqual(["Design audit", "Bug sweep", "Port", "Generic"]);
    expect(groupsShown()).toEqual(["In this project", "Built in", "Templates"]);
    expect(row("Generic").textContent).toContain("Plans with you");
    expect(row("Design audit").textContent).toContain("1 lane · 2 phases");
    expect(row("Bug sweep").textContent).toContain("No lanes or phases yet");
    // What it is for, once it says so.
    expect(row("Port").textContent).toContain("Moves a module");
    expect(chosen()?.dataset.fleetType).toBe("a");
    expect(editor()?.dataset.fleetTypeEditor).toBe("a");
  });

  it("narrows types, Generic and templates by the search, and by the filter", async () => {
    seed([type("a", "Design audit"), type("b", "Bug sweep")]);
    await show();
    const search = host.querySelector<HTMLInputElement>("[data-kit-search]")!;
    await typeAndLeave(search, "sweep");
    expect(names()).toEqual(["Bug sweep"]);
    await typeAndLeave(search, "zebra");
    expect(host.querySelector("[data-kit-nothing]")!.textContent).toContain("zebra");
    await typeAndLeave(search, "");
    await press(host.querySelector('[data-kit-scope="templates"]')!);
    expect(groupsShown()).toEqual(["Templates"]);
    await press(host.querySelector('[data-kit-scope="project"]')!);
    expect(groupsShown()).toEqual(["In this project", "Built in"]);
  });

  it("shows Generic's own pane, with nothing to edit, when it is picked", async () => {
    seed([type("a", "Design audit")]);
    await show();
    await press(row("Generic"));
    expect(chosen()?.dataset.fleetType).toBe("generic");
    expect(editor()).toBeNull();
    const pane = host.querySelector<HTMLElement>("[data-fleet-type-generic]")!;
    expect(pane.textContent).toContain("Plans with you");
    expect(pane.querySelector("input, textarea")).toBeNull();
    // It starts a Fleet, as every type's page does, and that is all.
    expect([...pane.querySelectorAll("button")].map((b) => b.hasAttribute("data-start-fleet"))).toEqual([true]);
    // It has no delete nor duplicate: they are the editor's.
    expect(host.querySelector('button[aria-label="Delete"]')).toBeNull();
  });

  it("has Generic alone, chosen, when the repo has no type yet, and the list says so", async () => {
    await show();
    expect(names()).toEqual(["Generic"]);
    expect(chosen()?.dataset.fleetType).toBe("generic");
    expect(host.querySelector('[data-kit-group="project"]')?.textContent).toContain("None yet");
    expect(host.querySelector("[data-fleet-types-empty]")).not.toBeNull();
  });

  it("edits the type picked", async () => {
    seed([type("a", "Alpha"), type("b", "Beta")]);
    await show();
    await press(row("Beta"));
    expect(chosen()?.dataset.fleetType).toBe("b");
    expect(editor()?.dataset.fleetTypeEditor).toBe("b");
  });

  it("asks to open a project when none is", async () => {
    projectsStore.setState({ activeId: null });
    await act(async () => root.render(<FleetTypesSection />));
    expect(host.textContent).toContain("Open a project to see its fleet types");
    expect(host.querySelector("ul")).toBeNull();
  });

  it("says the types could not be read, and offers another try", async () => {
    mockIPC((cmd) => {
      if (cmd === "get_setting") throw { kind: "db", message: "database is locked" };
      return null;
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await act(async () => root.render(<FleetTypesSection />));
    await vi.waitFor(() => expect(host.textContent).toContain("Could not read the fleet types"));
    expect(host.querySelector("ul")).toBeNull();
    expect([...host.querySelectorAll("button")].map((b) => b.textContent?.trim())).toContain("Try again");
    warn.mockRestore();
  });
});

describe("making and removing types", () => {
  it('adds "New fleet type", then "New fleet type (2)", and chooses each, its name field ready to type', async () => {
    await show();
    await press(newTypeButton());
    await vi.waitFor(() => expect(names()).toEqual(["New fleet type", "Generic"]));
    expect(chosen()?.dataset.fleetType).toBe(editor()?.dataset.fleetTypeEditor);
    await vi.waitFor(() => expect(document.activeElement).toBe(input("[data-fleet-type-name]")));
    await press(newTypeButton());
    await vi.waitFor(() => expect(names()).toEqual(["New fleet type", "New fleet type (2)", "Generic"]));
    expect(rowName(chosen()!)).toBe("New fleet type (2)");
    await vi.waitFor(() => expect(saved().types.map((t) => t.name)).toEqual(["New fleet type", "New fleet type (2)"]));
    // An empty type: Generic's switches, nothing else set.
    expect(saved().types[0]).toMatchObject({ description: "", playbook: "", roles: [], phases: [], switches: GENERIC_SWITCHES, maxActive: null, reportsFolder: "", scratchFolder: "", templateId: null });
  });

  it('duplicates the chosen type under "Name (2)", right after it', async () => {
    seed([type("a", "Alpha", { roles: [role("Auditor")], playbook: "Plan first" }), type("b", "Beta")]);
    await show();
    await press(byLabel("Duplicate"));
    await vi.waitFor(() => expect(names()).toEqual(["Alpha", "Alpha (2)", "Beta", "Generic"]));
    expect(rowName(chosen()!)).toBe("Alpha (2)");
    await vi.waitFor(() => expect(saved().types.map((t) => t.name)).toEqual(["Alpha", "Alpha (2)", "Beta"]));
    expect(saved().types[1]).toMatchObject({ playbook: "Plan first", roles: [role("Auditor")] });
  });

  it("asks before it deletes, and a no changes nothing", async () => {
    seed([type("a", "Alpha"), type("b", "Beta")]);
    await show();
    await press(byLabel("Delete"));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("Delete the fleet type Alpha?");
    const writes = settings.get(KEY);
    await act(async () => answerConfirm(false));
    expect(names()).toEqual(["Alpha", "Beta", "Generic"]);
    expect(settings.get(KEY)).toBe(writes);
  });

  it("deletes on a yes, and edits its neighbour", async () => {
    seed([type("a", "Alpha"), type("b", "Beta"), type("c", "Gamma")]);
    await show();
    await press(row("Beta"));
    await press(byLabel("Delete"));
    await act(async () => answerConfirm(true));
    await vi.waitFor(() => expect(names()).toEqual(["Alpha", "Gamma", "Generic"]));
    expect(chosen()?.dataset.fleetType).toBe("c");
    await vi.waitFor(() => expect(saved().types.map((t) => t.id)).toEqual(["a", "c"]));
  });

  it("falls back to the type before when the last one goes, and to Generic when it was the only one", async () => {
    seed([type("a", "Alpha"), type("b", "Beta")]);
    await show();
    await press(row("Beta"));
    await press(byLabel("Delete"));
    await act(async () => answerConfirm(true));
    await vi.waitFor(() => expect(names()).toEqual(["Alpha", "Generic"]));
    expect(chosen()?.dataset.fleetType).toBe("a");
    await press(byLabel("Delete"));
    await act(async () => answerConfirm(true));
    await vi.waitFor(() => expect(names()).toEqual(["Generic"]));
    expect(chosen()?.dataset.fleetType).toBe("generic");
    expect(saved().types).toEqual([]);
  });
});

describe("undoing a delete", () => {
  const undo = () => act(async () => void (vi.mocked(toast.success).mock.lastCall![1] as unknown as { action: { onClick: () => void } }).action.onClick());

  it("brings a deleted type back in its place, chosen", async () => {
    seed([type("a", "Alpha"), type("b", "Beta", { playbook: "Read first" }), type("c", "Gamma")]);
    await show();
    await press(row("Beta"));
    await press(byLabel("Delete"));
    await act(async () => answerConfirm(true));
    await vi.waitFor(() => expect(saved().types.map((t) => t.id)).toEqual(["a", "c"]));
    expect(toast.success).toHaveBeenLastCalledWith("Fleet type Beta deleted", expect.anything());
    await undo();
    await vi.waitFor(() => expect(saved().types.map((t) => t.id)).toEqual(["a", "b", "c"]));
    expect(savedType("b").playbook).toBe("Read first");
  });

  it("writes over nothing made under its name meanwhile", async () => {
    seed([type("a", "Alpha")]);
    await show();
    await press(byLabel("Delete"));
    await act(async () => answerConfirm(true));
    await vi.waitFor(() => expect(saved().types).toEqual([]));
    const newer = await act(async () => fleetTypesStore.getState().create(PROJECT, { name: "Alpha" }));
    await undo();
    expect(saved().types.map((t) => t.id)).toEqual([newer.id]);
  });
});

describe("New from template", () => {
  const frontend = AGENT_PRESET_TEMPLATES[0];
  const template: FleetTypeTemplate = {
    id: "ui-audit",
    description: () => "Audits a UI, page by page",
    type: {
      name: "UI audit",
      playbook: "Capture, then audit",
      roles: [{ name: "Reviewer", description: "Looks at pages", presetTemplateId: frontend.id, level: "eleve", maxAtOnce: 2, isolation: "shared" }],
      phases: [{ title: "Audit", goal: "Look", roles: ["Reviewer"], gate: "" }],
      switches: { budgets: "targets", planApproval: "phase" },
      maxActive: 4,
      reportsFolder: "docs/ui/{mission}",
      scratchFolder: "",
    },
  };

  it("has no filter and no button for templates while there are none: nothing that leads nowhere", async () => {
    await show([]);
    expect(host.querySelector('[data-kit-scope="templates"]')).toBeNull();
    expect(host.querySelector("[data-browse-templates]")).toBeNull();
    expect(groupsShown()).not.toContain("Templates");
  });

  it("reads one before it is added, adding nothing: its line, its team, its phases, its instructions, and whether the repo has it", async () => {
    seed([type("a", "ui audit")]);
    await show([template]);
    const before = settings.get(KEY);
    await press(templateRow("ui-audit"));
    expect(templateRow("ui-audit").getAttribute("aria-current")).toBe("true");
    expect(chosen()).toBeNull();
    const page = preview()!;
    expect(page.textContent).toContain("Audits a UI, page by page");
    expect(page.querySelector('[data-template-role="Reviewer"]')!.textContent).toContain(frontend.preset.name);
    expect(page.querySelector('[data-template-phase="Audit"]')!.textContent).toContain("Look");
    expect(page.textContent).toContain("Capture, then audit");
    // A type of that name is in the repo already, whatever the case: the page says so.
    expect(page.querySelector("[data-template-here]")?.textContent).toBe("In this project");
    expect(settings.get(KEY)).toBe(before);
  });

  it("leads from a repo with no type to the templates, and to a blank one", async () => {
    await show([template]);
    const empty = host.querySelector<HTMLElement>("[data-fleet-types-empty]")!;
    expect([...empty.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(["New fleet type", "Browse templates"]);
    await press(empty.querySelector<HTMLElement>("[data-browse-templates]")!);
    expect(preview()?.dataset.templatePreview).toBe("ui-audit");
  });

  it("adds it as an ordinary type, chosen, and says it made the agent preset its role needed", async () => {
    await show([template]);
    await addTemplate("ui-audit");
    await vi.waitFor(() => expect(names()).toEqual(["UI audit", "Generic"]));
    expect(rowName(chosen()!)).toBe("UI audit");
    expect(editor()?.dataset.fleetTypeEditor).toBe(chosen()?.dataset.fleetType);
    await vi.waitFor(() => expect(saved().types).toHaveLength(1));
    const made = saved().types[0];
    const presets = (settings.get(presetsKey(PROJECT)) as { presets: AgentPreset[] }).presets;
    expect(presets.map((p) => p.name)).toEqual([frontend.preset.name]);
    expect(made).toMatchObject({ description: "Audits a UI, page by page", templateId: "ui-audit", playbook: "Capture, then audit", maxActive: 4, switches: { budgets: "targets", planApproval: "phase" } });
    expect(made.roles[0]).toMatchObject({ name: "Reviewer", presetId: presets[0].id, level: "eleve", maxAtOnce: 2, isolation: "shared" });
    expect(toast.success).toHaveBeenCalledWith("Added UI audit and 1 agent preset");
  });

  it("says nothing of presets when the repo had them all, and takes a free name when its own is taken", async () => {
    seedPresets([preset("p1", frontend.preset.name.toLowerCase())]);
    seed([type("a", "ui audit")]);
    await show([template]);
    await addTemplate("ui-audit");
    await vi.waitFor(() => expect(names()).toEqual(["ui audit", "UI audit (2)", "Generic"]));
    expect(rowName(chosen()!)).toBe("UI audit (2)");
    await vi.waitFor(() => expect(saved().types).toHaveLength(2));
    expect(saved().types[1].roles[0].presetId).toBe("p1");
    expect((settings.get(presetsKey(PROJECT)) as { presets: AgentPreset[] }).presets).toHaveLength(1);
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe("General", () => {
  it("refuses the name Generic, whatever its case, says so in place, and keeps the stored name", async () => {
    seed([type("a", "Alpha")]);
    await show();
    await typeAndLeave(input("[data-fleet-type-name]"), "generic");
    await vi.waitFor(() => expect(host.querySelector("[data-fleet-type-name]")?.textContent).toContain("generic is the name of today's Fleet"));
    expect(host.querySelector("[data-fleet-type-name] input")?.getAttribute("aria-invalid")).toBe("true");
    expect(names()).toEqual(["Alpha", "Generic"]);
    expect(savedType("a").name).toBe("Alpha");
  });

  it("refuses a name another type has, and a blank one", async () => {
    seed([type("a", "Alpha"), type("b", "Beta")]);
    await show();
    await typeAndLeave(input("[data-fleet-type-name]"), "beta");
    await vi.waitFor(() => expect(host.querySelector("[data-fleet-type-name]")?.textContent).toContain("Another fleet type is already named beta"));
    await typeAndLeave(input("[data-fleet-type-name]"), "   ");
    await vi.waitFor(() => expect(host.querySelector("[data-fleet-type-name]")?.textContent).toContain("A fleet type needs a name"));
    expect(names()).toEqual(["Alpha", "Beta", "Generic"]);
    expect(savedType("a").name).toBe("Alpha");
  });

  it("renames on a free name, saved, the list following", async () => {
    seed([type("a", "Alpha"), type("b", "Beta")]);
    await show();
    await typeAndLeave(input("[data-fleet-type-name]"), "  Omega ");
    await vi.waitFor(() => expect(names()).toEqual(["Omega", "Beta", "Generic"]));
    await vi.waitFor(() => expect(savedType("a").name).toBe("Omega"));
    expect(host.querySelector("[data-fleet-type-name]")?.textContent).not.toContain("already named");
  });

  it("saves the description and the reports folder when each field is left", async () => {
    seed([type("a", "Alpha")]);
    await show();
    const fields = host.querySelectorAll<HTMLInputElement>("[data-fleet-type-editor] input");
    // Name, description, max active, reports folder, scratch folder.
    expect(fields.length).toBeGreaterThanOrEqual(5);
    await typeAndLeave(fields[1], "A kind of work");
    await vi.waitFor(() => expect(savedType("a").description).toBe("A kind of work"));
    await typeAndLeave(input("[data-fleet-type-reports]"), "docs/audits/{mission}");
    await vi.waitFor(() => expect(savedType("a").reportsFolder).toBe("docs/audits/{mission}"));
  });

  it("shows the scratch folder as stored, with its placeholder when it is empty", async () => {
    seed([type("a", "Alpha", { scratchFolder: "{tmp}/design-audit/{mission}" }), type("b", "Beta")]);
    await show();
    expect(input("[data-fleet-type-scratch]").value).toBe("{tmp}/design-audit/{mission}");
    expect(host.querySelector("[data-fleet-type-scratch]")?.textContent).toContain("Scratch folder");
    expect(host.querySelector("[data-fleet-type-scratch]")?.textContent).toContain("Outside the project");
    await press(row("Beta"));
    expect(input("[data-fleet-type-scratch]").value).toBe("");
    expect(input("[data-fleet-type-scratch]").placeholder).toBe("{tmp}/{mission}");
  });

  it("saves the scratch folder when the field is left: {tmp}-based, a full path, or empty for none", async () => {
    seed([type("a", "Alpha")]);
    await show();
    await typeAndLeave(input("[data-fleet-type-scratch]"), "{tmp}/audit/{mission}");
    await vi.waitFor(() => expect(savedType("a").scratchFolder).toBe("{tmp}/audit/{mission}"));
    await typeAndLeave(input("[data-fleet-type-scratch]"), "D:/scratch/{mission}");
    await vi.waitFor(() => expect(savedType("a").scratchFolder).toBe("D:/scratch/{mission}"));
    // The repo's sibling is outside it, though its name starts like the repo's.
    await typeAndLeave(input("[data-fleet-type-scratch]"), "D:/repo2/scratch");
    await vi.waitFor(() => expect(savedType("a").scratchFolder).toBe("D:/repo2/scratch"));
    expect(host.querySelector("[data-fleet-type-scratch] [role=alert]")).toBeNull();
    await typeAndLeave(input("[data-fleet-type-scratch]"), "");
    await vi.waitFor(() => expect(savedType("a").scratchFolder).toBe(""));
  });

  it("refuses a scratch folder inside the repo, in place and whatever its case and slashes, and does not save it", async () => {
    seed([type("a", "Alpha", { scratchFolder: "{tmp}/keep" })]);
    const failed = vi.spyOn(toast, "error").mockImplementation(() => 0);
    await show();
    for (const inside of ["D:/repo", "d:\\REPO\\scratch\\{mission}", "D:/repo/"]) {
      await typeAndLeave(input("[data-fleet-type-scratch]"), inside);
      await vi.waitFor(() => expect(host.querySelector("[data-fleet-type-scratch] [role=alert]")?.textContent).toBe("The scratch folder lies inside the project: its agents could commit it"));
      expect(input("[data-fleet-type-scratch]").getAttribute("aria-invalid")).toBe("true");
      expect(savedType("a").scratchFolder).toBe("{tmp}/keep");
    }
    expect(failed).not.toHaveBeenCalled();
    failed.mockRestore();
    // A good value after a refusal saves, and the refusal goes.
    await typeAndLeave(input("[data-fleet-type-scratch]"), "{tmp}/audit");
    await vi.waitFor(() => expect(savedType("a").scratchFolder).toBe("{tmp}/audit"));
    expect(host.querySelector("[data-fleet-type-scratch] [role=alert]")).toBeNull();
  });

  it("refuses a scratch folder that is relative or climbs out with .., in place, and does not save it", async () => {
    seed([type("a", "Alpha", { scratchFolder: "{tmp}/keep" })]);
    const failed = vi.spyOn(toast, "error").mockImplementation(() => 0);
    await show();
    await typeAndLeave(input("[data-fleet-type-scratch]"), "scratch/x");
    await vi.waitFor(() => expect(host.querySelector("[data-fleet-type-scratch] [role=alert]")?.textContent).toBe("The scratch folder must be a full path, or start with {tmp}"));
    await typeAndLeave(input("[data-fleet-type-scratch]"), "{tmp}/../x");
    await vi.waitFor(() => expect(host.querySelector("[data-fleet-type-scratch] [role=alert]")?.textContent).toBe("The scratch folder may not use .. to climb out"));
    expect(savedType("a").scratchFolder).toBe("{tmp}/keep");
    expect(failed).not.toHaveBeenCalled();
    failed.mockRestore();
  });

  it("switches the budgets to targets and the plan approval to a phase at a time, and back", async () => {
    seed([type("a", "Alpha")]);
    await show();
    expect(combo("[data-fleet-type-budgets]").textContent).toBe("Enforced");
    expect(combo("[data-fleet-type-plan]").textContent).toBe("The whole plan");
    await pick("[data-fleet-type-budgets]", "Targets only");
    await vi.waitFor(() => expect(savedType("a").switches).toEqual({ budgets: "targets", planApproval: "whole" }));
    await pick("[data-fleet-type-plan]", "One phase at a time");
    await vi.waitFor(() => expect(savedType("a").switches).toEqual({ budgets: "targets", planApproval: "phase" }));
    expect(host.querySelector("[data-fleet-type-budgets]")?.textContent).toContain("Targets, not limits");
    await pick("[data-fleet-type-budgets]", "Enforced");
    await vi.waitFor(() => expect(savedType("a").switches).toEqual({ budgets: "enforced", planApproval: "phase" }));
  });

  it("saves the max active agents, empty for the mission's default, and refuses what is not a whole number", async () => {
    seed([type("a", "Alpha")]);
    await show();
    await typeAndLeave(input("[data-fleet-type-max]"), "6");
    await vi.waitFor(() => expect(savedType("a").maxActive).toBe(6));
    await typeAndLeave(input("[data-fleet-type-max]"), "many");
    await vi.waitFor(() => expect(host.querySelector("[data-fleet-type-max]")?.textContent).toContain("A cap is a whole number of 1 or more"));
    expect(savedType("a").maxActive).toBe(6);
    await typeAndLeave(input("[data-fleet-type-max]"), "0");
    await vi.waitFor(() => expect(host.querySelector("[data-fleet-type-max]")?.textContent).toContain("A cap is a whole number"));
    await typeAndLeave(input("[data-fleet-type-max]"), "");
    await vi.waitFor(() => expect(savedType("a").maxActive).toBeNull());
    expect(host.querySelector("[data-fleet-type-max]")?.textContent).not.toContain("A cap is");
  });
});

describe("Playbook", () => {
  it("saves the playbook when the field is left, never at a key", async () => {
    seed([type("a", "Alpha", { playbook: "Old" })]);
    await show();
    const field = host.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(field.value).toBe("Old");
    const before = settings.get(KEY);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Harness, then capture");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(settings.get(KEY)).toBe(before);
    await act(async () => void field.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    await vi.waitFor(() => expect(savedType("a").playbook).toBe("Harness, then capture"));
  });
});

describe("Workflow: lanes", () => {
  /** The lanes as the grid lists them, in order. */
  const lanes = () => [...host.querySelectorAll<HTMLElement>("[data-workflow-lane]")].map((r) => r.dataset.workflowLane);
  const card = (name: string) => `[data-role="${name}"]`;
  const panel = () => host.querySelector<HTMLElement>("[data-workflow-panel]");
  const openLane = (name: string) => press(byLabel(`Edit the lane ${name}`));

  it("opens on the workflow, says there are no lanes yet, and adds one at the end under a free name, its panel open", async () => {
    seed([type("a", "Alpha")]);
    await show();
    expect(host.querySelector("[data-workflow-empty]")?.textContent).toContain("No lanes yet");
    await press(host.querySelector("[data-add-role]")!);
    await vi.waitFor(() => expect(lanes()).toEqual(["New role"]));
    await vi.waitFor(() => expect(panel()?.querySelector(card("New role"))).not.toBeNull());
    await press(host.querySelector("[data-add-role]")!);
    await vi.waitFor(() => expect(lanes()).toEqual(["New role", "New role (2)"]));
    await vi.waitFor(() => expect(panel()?.querySelector(card("New role (2)"))).not.toBeNull());
    expect(savedType("a").roles).toEqual([role("New role"), role("New role (2)")]);
  });

  it("lists each lane with its kit, level, width and worktree in one line", async () => {
    seedPresets([preset("p1", "Reviewer preset")]);
    seed([type("a", "Alpha", { roles: [role("Auditor", { presetId: "p1", level: "eleve", maxAtOnce: 2, isolation: "shared" }), role("Writer", { maxAtOnce: 1 }), role("Scout")] })]);
    await show();
    await vi.waitFor(() => expect(host.querySelector('[data-workflow-lane="Auditor"]')?.textContent).toContain("Reviewer preset · High · up to 2 at once · shared worktree"));
    expect(host.querySelector('[data-workflow-lane="Writer"]')?.textContent).toContain("Fleet's setup · one at a time");
    expect(host.querySelector('[data-workflow-lane="Scout"]')?.textContent).toContain("Fleet's setup");
    expect(lanes()).toEqual(["Auditor", "Writer", "Scout"]);
  });

  it("shows a lane's fields as stored in its panel, the level as the interface says it", async () => {
    seedPresets([preset("p1", "Reviewer preset")]);
    seed([type("a", "Alpha", { roles: [role("Auditor", { description: "Reads", presetId: "p1", level: "eleve", maxAtOnce: 2, isolation: "shared" })] })]);
    await show();
    expect(panel()).toBeNull();
    await openLane("Auditor");
    expect(panel()?.dataset.workflowPanel).toBe("lane");
    await vi.waitFor(() => expect(combo("[data-role-preset]").textContent).toBe("Reviewer preset"));
    expect(input(`${card("Auditor")} [data-role-name]`).value).toBe("Auditor");
    expect(textarea(card("Auditor")).value).toBe("Reads");
    expect(combo("[data-role-level]").textContent).toBe("High");
    expect(input("[data-role-max]").value).toBe("2");
    expect(combo("[data-role-isolation]").textContent).toBe("Shared in a phase");
  });

  it("closes the panel with its X and with Escape, which the page does not take", async () => {
    seed([type("a", "Alpha", { roles: [role("Auditor")] })]);
    await show();
    await openLane("Auditor");
    expect(panel()).not.toBeNull();
    await press(byLabel("Close"));
    expect(panel()).toBeNull();
    await openLane("Auditor");
    const outer = vi.fn();
    document.addEventListener("keydown", outer);
    await act(async () => void byLabel("Edit the lane Auditor").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    document.removeEventListener("keydown", outer);
    expect(panel()).toBeNull();
    expect(outer).not.toHaveBeenCalled();
  });

  it("titles the card by the lane's name, and says what the name is for once, as a placeholder", async () => {
    seed([type("a", "Alpha", { roles: [role("Auditor"), role("Fixer"), role("Verifier")] })]);
    await show();
    await openLane("Fixer");
    expect([...host.querySelectorAll("[data-card-title]")].map((h) => h.textContent)).toEqual(["Fixer"]);
    expect(input(`${card("Fixer")} [data-role-name]`).placeholder).toBe("Name a plan uses");
    expect(host.textContent).toContain("Each lane is a role");
  });

  it("offers the repo's presets and none, and says Preset deleted for one the repo no longer has", async () => {
    seedPresets([preset("p1", "Frontend"), preset("p2", "Backend")]);
    seed([type("a", "Alpha", { roles: [role("Auditor", { presetId: "gone" })] })]);
    await show();
    await openLane("Auditor");
    await vi.waitFor(() => expect(combo("[data-role-preset]").textContent).toBe("Preset deleted"));
    expect(await optionsOf("[data-role-preset]")).toEqual(["The Fleet's own setup", "Frontend", "Backend", "Preset deleted"]);
    await pick("[data-role-preset]", "Backend");
    await vi.waitFor(() => expect(savedType("a").roles[0].presetId).toBe("p2"));
    expect(await optionsOf("[data-role-preset]")).toEqual(["The Fleet's own setup", "Frontend", "Backend"]);
    await pick("[data-role-preset]", "The Fleet's own setup");
    await vi.waitFor(() => expect(savedType("a").roles[0].presetId).toBeNull());
  });

  it("saves the level as the router's internal value, and the plan's again as none", async () => {
    seed([type("a", "Alpha", { roles: [role("Auditor")] })]);
    await show();
    await openLane("Auditor");
    expect(await optionsOf("[data-role-level]")).toEqual(["The plan's", "Low", "Medium", "High", "Extreme"]);
    await pick("[data-role-level]", "Low");
    await vi.waitFor(() => expect(savedType("a").roles[0].level).toBe("faible"));
    await pick("[data-role-level]", "Extreme");
    await vi.waitFor(() => expect(savedType("a").roles[0].level).toBe("extreme"));
    await pick("[data-role-level]", "The plan's");
    await vi.waitFor(() => expect(savedType("a").roles[0].level).toBeNull());
  });

  it("saves the cap and the isolation, and refuses a cap that is not a whole number", async () => {
    seed([type("a", "Alpha", { roles: [role("Auditor")] })]);
    await show();
    await openLane("Auditor");
    await typeAndLeave(input("[data-role-max]"), "3");
    await vi.waitFor(() => expect(savedType("a").roles[0].maxAtOnce).toBe(3));
    await typeAndLeave(input("[data-role-max]"), "-1");
    await vi.waitFor(() => expect(host.querySelector("[data-role-max]")?.textContent).toContain("A cap is a whole number"));
    expect(savedType("a").roles[0].maxAtOnce).toBe(3);
    await pick("[data-role-isolation]", "Shared in a phase");
    await vi.waitFor(() => expect(savedType("a").roles[0].isolation).toBe("shared"));
    expect(host.querySelector("[data-role-isolation]")?.textContent).toContain("share a worktree");
  });

  it("renames a lane in the phases that name it, refuses a name the roster has or a blank one, the panel staying on it", async () => {
    seed([type("a", "Alpha", { roles: [role("Auditor"), role("Scout")], phases: [phase("Audit", { roles: ["Auditor", "Scout"] })] })]);
    await show();
    await openLane("Scout");
    const nameOf = (name: string) => input(`${card(name)} [data-role-name]`);
    await typeAndLeave(nameOf("Scout"), "auditor");
    await vi.waitFor(() => expect(host.querySelector(`${card("Scout")} [data-role-name]`)?.textContent).toContain("already has a role named auditor"));
    await typeAndLeave(nameOf("Scout"), "  ");
    await vi.waitFor(() => expect(host.querySelector(`${card("Scout")} [data-role-name]`)?.textContent).toContain("A role needs a name"));
    expect(savedType("a").roles.map((r) => r.name)).toEqual(["Auditor", "Scout"]);
    await typeAndLeave(nameOf("Scout"), "Explorer");
    await vi.waitFor(() => expect(lanes()).toEqual(["Auditor", "Explorer"]));
    expect(savedType("a").phases[0].roles).toEqual(["Auditor", "Explorer"]);
    expect(panel()?.querySelector(card("Explorer"))).not.toBeNull();
  });

  it("moves a lane up and down, the panel following it, and removes one from the roster and the phases, closing the panel", async () => {
    seed([type("a", "Alpha", { roles: [role("One"), role("Two"), role("Three")], phases: [phase("Run", { roles: ["One", "Two", "Three"] })] })]);
    await show();
    await openLane("Three");
    expect(byLabel("Move Three down").disabled).toBe(true);
    await press(byLabel("Move Three up"));
    await vi.waitFor(() => expect(lanes()).toEqual(["One", "Three", "Two"]));
    await vi.waitFor(() => expect(panel()?.querySelector(card("Three"))).not.toBeNull());
    await press(byLabel("Move Three up"));
    await vi.waitFor(() => expect(lanes()).toEqual(["Three", "One", "Two"]));
    expect(byLabel("Move Three up").disabled).toBe(true);
    expect(savedType("a").roles.map((r) => r.name)).toEqual(["Three", "One", "Two"]);
    await openLane("One");
    await press(byLabel("Remove One"));
    await vi.waitFor(() => expect(lanes()).toEqual(["Three", "Two"]));
    expect(panel()).toBeNull();
    expect(savedType("a").roles.map((r) => r.name)).toEqual(["Three", "Two"]);
    expect(savedType("a").phases[0].roles).toEqual(["Two", "Three"]);
  });
});

describe("Workflow: phases", () => {
  const phases = () => [...host.querySelectorAll<HTMLElement>("[data-workflow-phase]")].map((p) => p.dataset.workflowPhase);
  const card = (title: string) => `[data-phase="${title}"]`;
  const cell = (lane: string, title: string) => host.querySelector<HTMLElement>(`[data-workflow-cell="${lane}|${title}"]`)!;
  const panel = () => host.querySelector<HTMLElement>("[data-workflow-panel]");
  const openPhase = (title: string) => press(byLabel(`Edit the phase ${title}`));

  it("draws a cell that is off, so that a person sees it can be switched on", async () => {
    seed([type("a", "Alpha", { roles: [role("Auditor")], phases: [{ title: "Plan", goal: "", roles: [], gate: "" }] })]);
    await show();
    expect([...cell("Auditor", "Plan").firstElementChild!.classList]).toEqual(expect.arrayContaining(["border-dashed", "border-dp-line"]));
    expect(cell("Auditor", "Plan").firstElementChild!.classList.contains("border-transparent")).toBe(false);
  });

  it("puts a tick in a cell that is on, and in the one bar of a type with no phases, never in one that is off", async () => {
    seed([type("a", "Alpha", { roles: [role("Auditor"), role("Writer")], phases: [phase("Audit", { roles: ["Auditor"] }), phase("Fix", { roles: ["Auditor"] })] })]);
    await show();
    const ticked = (lane: string, title: string) => cell(lane, title).querySelector("svg") !== null;
    expect([ticked("Auditor", "Audit"), ticked("Auditor", "Fix"), ticked("Writer", "Audit")]).toEqual([true, true, false]);
    await press(cell("Writer", "Audit"));
    await vi.waitFor(() => expect(ticked("Writer", "Audit")).toBe(true));
    // Its name comes in the app's hint, never in Windows' own.
    expect(host.querySelector("[data-workflow-cell][title], [data-workflow-gate][title]")).toBeNull();
  });

  it("ticks the whole mission of a type with no phases", async () => {
    seed([type("a", "Alpha", { roles: [role("Auditor")] })]);
    await show();
    expect(host.querySelector("td svg")).not.toBeNull();
  });

  it("writes the grid's heads at the scale's medium, not a table head's bold", async () => {
    seed([type("a", "Alpha", { roles: [role("Auditor")], phases: [{ title: "Plan", goal: "", roles: [], gate: "" }] })]);
    await show();
    for (const head of host.querySelectorAll('table thead th')) expect(head.classList.contains("font-medium")).toBe(true);
  });

  it("draws a type with no phases as one Whole mission column, and says what a phase would add", async () => {
    seed([type("a", "Alpha", { roles: [role("Auditor")] })]);
    await show();
    expect(phases()).toEqual([]);
    expect(host.querySelector("table")?.textContent).toContain("Whole mission");
    expect(host.textContent).toContain("No phases: every lane works from the start");
  });

  it("adds a phase at the end under a free title, with no roles and no gate, its panel open; the columns stand with no lane yet", async () => {
    seed([type("a", "Alpha")]);
    await show();
    await press(host.querySelector("[data-add-phase]")!);
    await vi.waitFor(() => expect(phases()).toEqual(["New phase"]));
    expect(panel()?.dataset.workflowPanel).toBe("phase");
    expect(host.querySelector("td[data-workflow-empty]")?.textContent).toContain("No lanes yet");
    await press(host.querySelector("[data-add-phase]")!);
    await vi.waitFor(() => expect(phases()).toEqual(["New phase", "New phase (2)"]));
    expect(savedType("a").phases).toEqual([phase("New phase"), phase("New phase (2)")]);
  });

  it("numbers the phases in order and marks those with a gate, its question for a screen reader", async () => {
    seed([type("a", "Alpha", { roles: [role("Auditor")], phases: [phase("Capture", { gate: "Is this your app?" }), phase("Audit")] })]);
    await show();
    const head = (title: string) => host.querySelector<HTMLElement>(`[data-workflow-phase="${title}"]`)!;
    expect(head("Capture").textContent).toContain("1");
    expect(head("Capture").querySelector("[data-workflow-gate]")?.textContent).toContain("Gate: Is this your app?");
    expect(head("Audit").textContent).toContain("2");
    expect(head("Audit").querySelector("[data-workflow-gate]")).toBeNull();
  });

  it("turns a lane on and off in a phase with its cell, kept in the roster's order", async () => {
    seed([type("a", "Alpha", { roles: [role("Harness"), role("Auditor"), role("Writer")], phases: [phase("Audit", { roles: ["Writer"] })] })]);
    await show();
    expect(cell("Writer", "Audit").getAttribute("aria-checked")).toBe("true");
    expect(cell("Harness", "Audit").getAttribute("aria-checked")).toBe("false");
    expect(cell("Harness", "Audit").getAttribute("aria-label")).toBe("Harness works in Audit");
    await press(cell("Harness", "Audit"));
    await vi.waitFor(() => expect(savedType("a").phases[0].roles).toEqual(["Harness", "Writer"]));
    await vi.waitFor(() => expect(cell("Harness", "Audit").getAttribute("aria-checked")).toBe("true"));
    await press(cell("Writer", "Audit"));
    await vi.waitFor(() => expect(savedType("a").phases[0].roles).toEqual(["Harness"]));
  });

  it("saves a phase's goal and gate in its panel, and its title, refusing one the flow has or a blank; the panel lists no lanes", async () => {
    seed([type("a", "Alpha", { roles: [role("Auditor")], phases: [phase("Capture"), phase("Audit")] })]);
    await show();
    await openPhase("Capture");
    expect(host.querySelector(`${card("Capture")} [data-phase-roles]`)).toBeNull();
    await typeAndLeave(textarea(card("Capture")), "Shoot each story");
    await vi.waitFor(() => expect(savedType("a").phases[0].goal).toBe("Shoot each story"));
    await typeAndLeave(host.querySelector<HTMLInputElement>(`${card("Capture")} input[placeholder="Is this your app?"]`)!, "Is this your app?");
    await vi.waitFor(() => expect(savedType("a").phases[0].gate).toBe("Is this your app?"));
    await openPhase("Audit");
    const title = (name: string) => input(`${card(name)} [data-phase-title]`);
    await typeAndLeave(title("Audit"), "capture");
    await vi.waitFor(() => expect(host.querySelector(`${card("Audit")} [data-phase-title]`)?.textContent).toContain("already has a phase titled capture"));
    await typeAndLeave(title("Audit"), " ");
    await vi.waitFor(() => expect(host.querySelector(`${card("Audit")} [data-phase-title]`)?.textContent).toContain("A phase needs a title"));
    expect(savedType("a").phases.map((p) => p.title)).toEqual(["Capture", "Audit"]);
    await typeAndLeave(title("Audit"), "Review");
    await vi.waitFor(() => expect(phases()).toEqual(["Capture", "Review"]));
  });

  it("moves a phase, the panel following it, and removes one, closing the panel", async () => {
    seed([type("a", "Alpha", { roles: [role("Auditor")], phases: [phase("One"), phase("Two"), phase("Three")] })]);
    await show();
    await openPhase("Three");
    expect(byLabel("Move Three down").disabled).toBe(true);
    await press(byLabel("Move Three up"));
    await vi.waitFor(() => expect(phases()).toEqual(["One", "Three", "Two"]));
    await vi.waitFor(() => expect(panel()?.querySelector(card("Three"))).not.toBeNull());
    await openPhase("One");
    await press(byLabel("Remove One"));
    await vi.waitFor(() => expect(phases()).toEqual(["Three", "Two"]));
    expect(panel()).toBeNull();
    expect(savedType("a").phases.map((p) => p.title)).toEqual(["Three", "Two"]);
  });
});

describe("Generic", () => {
  it("draws how a Generic Fleet runs, in four steps, and what a fleet type adds", async () => {
    await show();
    const steps = [...host.querySelectorAll("[data-generic-flow] li")].map((li) => li.textContent ?? "");
    expect(steps).toHaveLength(4);
    expect(steps[0]).toContain("It plans with you");
    expect(steps[2]).toContain("Each owner gets a lane");
    expect(steps[3]).toContain("The Manager merges");
    expect(host.querySelector("[data-fleet-type-generic]")?.textContent).toContain("A fleet type sets this up in advance");
  });
});
