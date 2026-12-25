// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { agentPresetsStore, type AgentPreset } from "@/agentPresets";
import { readSavedFleetTypes } from "@/fleetTypes/ipc";
import { fleetTypesStore } from "@/fleetTypes/store";
import { GENERIC_SWITCHES, type FleetRole, type FleetType } from "@/fleetTypes/types";
import { fleetScratchFolder } from "@/ipc/fleetScratch";
import { fleetSession } from "@/nodes/terminal/launch";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import {
  fleetTypeBlock,
  fleetTypeOf,
  GENERIC_READ,
  grantedFolders,
  missionFolders,
  missionScratch,
  planRoleOf,
  planRoles,
  reportsFolderFor,
  rosterLookup,
  scratchRefusal,
  sharesWorktree,
  typeBlockFor,
  typedBriefNote,
  typedFleet,
  type FleetTypeRead,
  typeMaxActive,
  typeMaxOf,
} from "./fleetType";
import { MAX_AGENTS, type Mission } from "./mission";
import { designAuditTemplate } from "@/fleetTypes/templates/designAudit";

/**
 * A fleet type reaching its mission (docs/design/fleets.md, "How it applies"): the block of the Fleet's and Manager's
 * prompts, the roster plans read, the folders resolved at the go-ahead, the agents' briefs and the scratch folder their
 * Claude sessions are granted.
 */

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/ipc/fleetScratch", () => ({ fleetScratchFolder: vi.fn() }));
vi.mock("@/fleetTypes/ipc", () => ({ readSavedFleetTypes: vi.fn(), saveFleetTypes: vi.fn() }));

const role = (name: string, extra: Partial<FleetRole> = {}): FleetRole => ({ name, description: `${name} does its part.`, presetId: null, level: null, maxAtOnce: null, isolation: "own", ...extra });
const AUDITOR = role("Auditor", { description: "Audits one screen.", presetId: "p-audit", level: "eleve", maxAtOnce: 2, isolation: "shared" });
const JOURNEY = role("Journey", { description: "Walks a flow" });
const REPORTER = role("Reporter", { description: "Writes the summary.", presetId: "p-gone" });
const AUDIT: FleetType = {
  id: "t-audit",
  name: "Design audit",
  description: "Audit a UI.",
  playbook: "Capture, then audit.\nWrite one report per screen.",
  roles: [AUDITOR, JOURNEY, REPORTER],
  phases: [
    { title: "Capture", goal: "Take the captures", roles: ["Journey"], gate: "Are these the screens?" },
    { title: "Audit", goal: "Audit each one.", roles: [], gate: "" },
  ],
  switches: { budgets: "targets", planApproval: "phase" },
  maxActive: 6,
  reportsFolder: "docs/audits/{mission}",
  scratchFolder: "{tmp}/x/{mission}",
  templateId: null,
};
const BARE: FleetType = { ...AUDIT, id: "t-bare", name: "Bare", description: "", playbook: "", roles: [], phases: [], switches: { ...GENERIC_SWITCHES }, maxActive: null, reportsFolder: "", scratchFolder: "" };

const AUDITOR_KIT: AgentPreset = {
  id: "p-audit", name: "Auditor kit", agent: "claude", model: null, effort: null, permission: null, skills: [], plugins: [], mcpServers: [], subagents: [], carriedMcpServers: [], instructions: "",
};
const TMP = "C:/Temp/dummyplane/p1";
const RESOLVED = { reports: "docs/audits/auth", scratch: `${TMP}/x/auth` };

const repoHas = (presets: AgentPreset[]) => agentPresetsStore.setState({ byProject: { p1: { presets, defaultId: null, subagentDefaultId: null } }, status: { p1: "ready" }, deleted: {}, version: 0 });
const storeHas = (...types: FleetType[]) => fleetTypesStore.setState({ byProject: { p1: { types } }, status: { p1: "ready" } });

async function addFleet(options: { typeId?: string; agent?: "claude" | "codex"; mission?: Partial<Mission> } = {}) {
  await nodesStore.getState().create("chef", {
    workspaceId: "w1",
    kind: "fleet",
    payload: {
      name: "Chef",
      session: fleetSession("Chef", { cwd: "C:/code/proj", shell: "default" }, options.agent ?? "claude"),
      ...(options.typeId ? { fleetTypeId: options.typeId } : {}),
      ...(options.mission ? { mission: { state: "redaction", maxAgents: 4, members: [], ...options.mission } as Mission } : {}),
    },
  });
}

const agentTerminal = (extra: Record<string, unknown> = {}) => ({ title: "Thor", name: "Thor", agent: "claude" as const, cwd: "C:/code/proj", shell: "default" as const, command: "", ...extra });

beforeEach(async () => {
  mockIPC(() => undefined);
  vi.clearAllMocks();
  vi.mocked(fleetScratchFolder).mockImplementation(async ({ template, mission }) => template.replace("{tmp}", TMP).split("{mission}").join(mission ?? "{mission}"));
  vi.mocked(readSavedFleetTypes).mockResolvedValue({ types: [AUDIT] });
  nodesStore.setState({ nodes: {} });
  workspacesStore.setState({ activeId: "w1", projectId: "p1", workspaces: [{ id: "w1", projectId: "p1", name: "A", position: 0, pantheon: null, kind: "canvas", folder: null }] });
  agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
  fleetTypesStore.setState({ byProject: {}, status: {} });
  repoHas([AUDITOR_KIT]);
});

describe("which fleet has a type", () => {
  it("is a fleet whose node names one: a Generic fleet and a node that is no fleet have none", async () => {
    await addFleet();
    await nodesStore.getState().create("t1", { workspaceId: "w1", kind: "terminal", payload: agentTerminal({ fleetTypeId: "t-audit" }) });
    expect(typedFleet("chef")).toBe(false);
    expect(typedFleet("t1")).toBe(false);
    expect(typedFleet("nobody")).toBe(false);
    nodesStore.setState({ nodes: {} });
    await addFleet({ typeId: "t-audit" });
    expect(typedFleet("chef")).toBe(true);
  });

  it("is read as Generic without a wait, the store's fleet types never loaded", async () => {
    await addFleet();
    const load = vi.spyOn(fleetTypesStore.getState(), "load");
    expect(await fleetTypeOf("chef")).toEqual({ kind: "generic" });
    expect(await fleetTypeOf("nobody")).toEqual({ kind: "generic" });
    expect(load).not.toHaveBeenCalled();
    expect(readSavedFleetTypes).not.toHaveBeenCalled();
    expect(GENERIC_READ).toEqual({ kind: "generic" });
  });

  it("is read from its project's types: the type, or deleted once they are read without it", async () => {
    await addFleet({ typeId: "t-audit" });
    expect(await fleetTypeOf("chef")).toEqual({ kind: "type", type: AUDIT, projectId: "p1" });
    expect(readSavedFleetTypes).toHaveBeenCalledWith("p1");
    nodesStore.setState({ nodes: {} });
    await addFleet({ typeId: "gone" });
    expect(await fleetTypeOf("chef")).toEqual({ kind: "deleted" });
  });

  it("is unread when its types cannot be read, or its project is not found: never a throw", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(readSavedFleetTypes).mockRejectedValue(new Error("no database"));
    await addFleet({ typeId: "t-audit" });
    expect(await fleetTypeOf("chef")).toEqual({ kind: "unread" });
    workspacesStore.setState({ projectId: null, workspaces: [] });
    fleetTypesStore.setState({ byProject: {}, status: {} });
    expect(await fleetTypeOf("chef")).toEqual({ kind: "unread" });
  });
});

describe("a role as a task keeps it, and the roster a plan reads", () => {
  it("is its name, its cap when it has one and a shared worktree when it shares", () => {
    expect(planRoleOf(AUDITOR)).toEqual({ name: "Auditor", maxAtOnce: 2, shared: true });
    expect(planRoleOf(JOURNEY)).toEqual({ name: "Journey" });
  });

  it("is read from the type's roster by name, whatever its case, with the preset and level its role brings", () => {
    const lookup = rosterLookup(AUDIT, new Map([[AUDITOR_KIT.id, { id: AUDITOR_KIT.id, name: AUDITOR_KIT.name }]]));
    expect(lookup.names).toEqual(["Auditor", "Journey", "Reporter"]);
    expect(lookup.find(" auditor ")).toEqual({ role: { name: "Auditor", maxAtOnce: 2, shared: true }, preset: { id: "p-audit", name: "Auditor kit" }, level: "eleve" });
    expect(lookup.find("Journey")).toEqual({ role: { name: "Journey" } });
    // Its preset is not among the repo's: the role stands, with no preset.
    expect(lookup.find("Reporter")).toEqual({ role: { name: "Reporter" } });
    expect(lookup.find("Ghost")).toBeUndefined();
    expect(lookup.none).toBeUndefined();
  });

  it("is not read when no item names a role: nothing is loaded", async () => {
    await addFleet({ typeId: "t-audit" });
    expect(await planRoles("chef", [{ titre: "A" }, { titre: "B", role: "" }, { titre: "C", role: null }])).toBeUndefined();
    expect(await planRoles("chef", undefined)).toBeUndefined();
    expect(await planRoles("chef", "not a list")).toBeUndefined();
    expect(await planRoles("chef", [null, 3, "Auditor"])).toBeUndefined();
    expect(readSavedFleetTypes).not.toHaveBeenCalled();
    expect(fleetTypesStore.getState().status).toEqual({});
  });

  it("is the typed fleet's roster, its roles' presets named by the repo", async () => {
    await addFleet({ typeId: "t-audit" });
    const lookup = await planRoles("chef", [{ titre: "A", role: "auditor" }]);
    expect(lookup?.names).toEqual(["Auditor", "Journey", "Reporter"]);
    expect(lookup?.find("AUDITOR")?.preset).toEqual({ id: "p-audit", name: "Auditor kit" });
    expect(lookup?.find("Reporter")?.preset).toBeUndefined();
  });

  it("has no preset on a team that runs Codex, which takes none", async () => {
    await addFleet({ typeId: "t-audit", agent: "codex" });
    const lookup = await planRoles("chef", [{ role: "Auditor" }]);
    expect(lookup?.find("Auditor")).toEqual({ role: { name: "Auditor", maxAtOnce: 2, shared: true }, level: "eleve" });
  });

  it("says why a fleet has no roster: Generic, a deleted type, a type not read", async () => {
    await addFleet();
    expect(await planRoles("chef", [{ role: "Auditor" }])).toMatchObject({ names: [], none: "generic" });
    nodesStore.setState({ nodes: {} });
    await addFleet({ typeId: "gone" });
    const deleted = await planRoles("chef", [{ role: "Auditor" }]);
    expect(deleted).toMatchObject({ names: [], none: "deleted" });
    expect(deleted?.find("Auditor")).toBeUndefined();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    fleetTypesStore.setState({ byProject: {}, status: {} });
    vi.mocked(readSavedFleetTypes).mockRejectedValue(new Error("no database"));
    expect(await planRoles("chef", [{ role: "Auditor" }])).toMatchObject({ none: "unread" });
  });
});

describe("a typed fleet's Max active agents", () => {
  it("is the type's, within what a mission takes", async () => {
    await addFleet({ typeId: "t-audit" });
    expect(await typeMaxActive("chef")).toBe(6);
    storeHas({ ...AUDIT, maxActive: 50 });
    expect(await typeMaxActive("chef")).toBe(8);
  });

  it("is none on Generic, a type without one, a deleted type", async () => {
    await addFleet();
    expect(await typeMaxActive("chef")).toBeUndefined();
    nodesStore.setState({ nodes: {} });
    await addFleet({ typeId: "t-bare" });
    storeHas(BARE);
    expect(await typeMaxActive("chef")).toBeUndefined();
    nodesStore.setState({ nodes: {} });
    await addFleet({ typeId: "gone" });
    expect(await typeMaxActive("chef")).toBeUndefined();
  });

  it("is what typeMaxOf says of the type read, for the panel that has the type at hand", async () => {
    await addFleet({ typeId: "t-audit" });
    expect(await typeMaxActive("chef")).toBe(typeMaxOf(AUDIT));
    storeHas({ ...AUDIT, maxActive: 50 });
    expect(await typeMaxActive("chef")).toBe(typeMaxOf({ ...AUDIT, maxActive: 50 }));
  });
});

describe("a type's Max active agents, read from the type", () => {
  it("is the type's own, when a mission takes that many", () => {
    expect(typeMaxOf({ maxActive: 1 })).toBe(1);
    expect(typeMaxOf({ maxActive: 6 })).toBe(6);
    expect(typeMaxOf({ maxActive: MAX_AGENTS })).toBe(MAX_AGENTS);
  });

  it("is within what a mission takes: never more than its limit", () => {
    expect(typeMaxOf({ maxActive: MAX_AGENTS + 1 })).toBe(MAX_AGENTS);
    expect(typeMaxOf({ maxActive: 50 })).toBe(MAX_AGENTS);
    expect(MAX_AGENTS).toBe(8);
  });

  it("is none for a type without one", () => {
    expect(typeMaxOf({ maxActive: null })).toBeUndefined();
  });
});

describe("a mission's folders", () => {
  it("has {mission} replaced by its slug in the reports folder, wherever it stands", () => {
    expect(reportsFolderFor("docs/audits/{mission}", "auth")).toBe("docs/audits/auth");
    expect(reportsFolderFor("{mission}/{mission}", "a")).toBe("a/a");
    expect(reportsFolderFor("docs/audits", "auth")).toBe("docs/audits");
  });

  describe("checked before any worktree is made", () => {
    it("is told by Rust with create false, and passes when Rust accepts it", async () => {
      await addFleet({ typeId: "t-audit" });
      expect(await scratchRefusal("chef", "C:/code/proj")).toBeNull();
      expect(fleetScratchFolder).toHaveBeenCalledTimes(1);
      expect(fleetScratchFolder).toHaveBeenCalledWith({ project: "C:/code/proj", projectId: "p1", template: "{tmp}/x/{mission}", create: false });
    });

    it("is refused with the type's name and Rust's reason", async () => {
      await addFleet({ typeId: "t-audit" });
      vi.mocked(fleetScratchFolder).mockRejectedValue(new Error("The scratch folder is inside the repo."));
      expect(await scratchRefusal("chef", "C:/code/proj")).toBe('Fleet type "Design audit": The scratch folder is inside the repo.');
      vi.mocked(fleetScratchFolder).mockRejectedValue("a text, not an Error");
      expect(await scratchRefusal("chef", "C:/code/proj")).toBe('Fleet type "Design audit": a text, not an Error');
    });

    it("asks nothing of Rust for Generic, a type without a scratch folder, or a type not read", async () => {
      await addFleet();
      expect(await scratchRefusal("chef", "C:/code/proj")).toBeNull();
      nodesStore.setState({ nodes: {} });
      await addFleet({ typeId: "t-bare" });
      storeHas(BARE);
      expect(await scratchRefusal("chef", "C:/code/proj")).toBeNull();
      nodesStore.setState({ nodes: {} });
      await addFleet({ typeId: "gone" });
      expect(await scratchRefusal("chef", "C:/code/proj")).toBeNull();
      expect(fleetScratchFolder).not.toHaveBeenCalled();
    });
  });

  describe("resolved at the go-ahead", () => {
    it("are the reports folder for the slug and the scratch folder Rust made for it (create true, the mission's slug)", async () => {
      await addFleet({ typeId: "t-audit" });
      expect(await missionFolders("chef", "C:/code/proj", "auth")).toEqual(RESOLVED);
      expect(fleetScratchFolder).toHaveBeenCalledWith({ project: "C:/code/proj", projectId: "p1", template: "{tmp}/x/{mission}", mission: "auth", create: true });
    });

    it("are only what the type has: reports alone, or scratch alone", async () => {
      await addFleet({ typeId: "t-audit" });
      storeHas({ ...AUDIT, scratchFolder: "" });
      expect(await missionFolders("chef", "C:/code/proj", "auth")).toEqual({ reports: "docs/audits/auth" });
      expect(fleetScratchFolder).not.toHaveBeenCalled();
      storeHas({ ...AUDIT, reportsFolder: "" });
      expect(await missionFolders("chef", "C:/code/proj", "auth")).toEqual({ scratch: `${TMP}/x/auth` });
    });

    it("are none on Generic, a type with neither, a deleted or unread type", async () => {
      await addFleet();
      expect(await missionFolders("chef", "C:/code/proj", "auth")).toBeUndefined();
      nodesStore.setState({ nodes: {} });
      await addFleet({ typeId: "t-bare" });
      storeHas(BARE);
      expect(await missionFolders("chef", "C:/code/proj", "auth")).toBeUndefined();
      nodesStore.setState({ nodes: {} });
      await addFleet({ typeId: "gone" });
      expect(await missionFolders("chef", "C:/code/proj", "auth")).toBeUndefined();
      expect(fleetScratchFolder).not.toHaveBeenCalled();
    });

    it("throw Rust's refusal, with the type's name, when the scratch folder cannot be made", async () => {
      await addFleet({ typeId: "t-audit" });
      vi.mocked(fleetScratchFolder).mockRejectedValue(new Error("Access denied."));
      await expect(missionFolders("chef", "C:/code/proj", "auth")).rejects.toThrow('Fleet type "Design audit": Access denied.');
    });
  });
});

describe("the scratch folder a mission grants its Claude sessions", () => {
  it("is its folder from the go-ahead on, not while it is drafted or planned", async () => {
    for (const state of ["redaction", "plan"] as const) {
      nodesStore.setState({ nodes: {} });
      await addFleet({ typeId: "t-audit", mission: { state, folders: RESOLVED } });
      expect(missionScratch("chef")).toBeUndefined();
    }
    for (const state of ["lancement", "en_cours", "terminee"] as const) {
      nodesStore.setState({ nodes: {} });
      await addFleet({ typeId: "t-audit", mission: { state, folders: RESOLVED } });
      expect(missionScratch("chef")).toBe(RESOLVED.scratch);
    }
  });

  it("is none for a mission without folders, a fleet with no mission, and a node that is no fleet", async () => {
    await addFleet({ typeId: "t-audit", mission: { state: "en_cours" } });
    expect(missionScratch("chef")).toBeUndefined();
    expect(missionScratch("nobody")).toBeUndefined();
    nodesStore.setState({ nodes: {} });
    await addFleet({ typeId: "t-audit", mission: { state: "en_cours", folders: { reports: "docs/a" } } });
    expect(missionScratch("chef")).toBeUndefined();
  });

  describe("granted to a session (--add-dir)", () => {
    it("is a terminal's own addDirs, trimmed of nothing and deduplicated whatever the case", async () => {
      await nodesStore.getState().create("t1", { workspaceId: "w1", kind: "terminal", payload: agentTerminal() });
      expect(grantedFolders("t1", { agent: "claude", addDirs: [`${TMP}/x/auth`, `${TMP.toUpperCase()}/X/AUTH`, "D:/other"] })).toEqual([`${TMP}/x/auth`, "D:/other"]);
      expect(grantedFolders("t1", { agent: "claude" })).toEqual([]);
      expect(grantedFolders("t1", { agent: "claude", addDirs: [] })).toEqual([]);
    });

    it("is a Codex terminal's too (`--add-dir`), its Fleet's mission's scratch folder included", async () => {
      await nodesStore.getState().create("t1", { workspaceId: "w1", kind: "terminal", payload: agentTerminal({ agent: "codex" }) });
      expect(grantedFolders("t1", { agent: "codex", addDirs: [RESOLVED.scratch] })).toEqual([RESOLVED.scratch]);
      nodesStore.setState({ nodes: {} });
      await addFleet({ typeId: "t-audit", agent: "codex", mission: { state: "en_cours", folders: RESOLVED } });
      expect(grantedFolders("chef", { agent: "codex" })).toEqual([RESOLVED.scratch]);
    });

    it("is none for a CLI that takes no `--add-dir`, whatever it was given", async () => {
      for (const agent of ["cursor", "qwen", "aider", "shell"] as const) {
        expect(grantedFolders("t1", { agent, addDirs: [RESOLVED.scratch] }), agent).toEqual([]);
      }
    });

    it("is, for a Fleet, its mission's scratch folder from the go-ahead on, not in drafting or planning", async () => {
      await addFleet({ typeId: "t-audit", mission: { state: "redaction", folders: RESOLVED } });
      expect(grantedFolders("chef", { agent: "claude" })).toEqual([]);
      nodesStore.setState({ nodes: {} });
      await addFleet({ typeId: "t-audit", mission: { state: "plan", folders: RESOLVED } });
      expect(grantedFolders("chef", { agent: "claude" })).toEqual([]);
      nodesStore.setState({ nodes: {} });
      await addFleet({ typeId: "t-audit", mission: { state: "en_cours", folders: RESOLVED } });
      expect(grantedFolders("chef", { agent: "claude" })).toEqual([RESOLVED.scratch]);
      // Once only, beside a grant of its own that names it too.
      expect(grantedFolders("chef", { agent: "claude", addDirs: ["D:/other", RESOLVED.scratch] })).toEqual(["D:/other", RESOLVED.scratch]);
    });

    it("is not the Fleet's mission's for a terminal beside it: its own grants only", async () => {
      await addFleet({ typeId: "t-audit", mission: { state: "en_cours", folders: RESOLVED } });
      await nodesStore.getState().create("t1", { workspaceId: "w1", kind: "terminal", payload: agentTerminal() });
      expect(grantedFolders("t1", { agent: "claude" })).toEqual([]);
    });
  });
});

describe("the block a typed fleet's prompts carry", () => {
  const lines = (block: string | undefined) => (block ?? "").split("\n");

  it("says once under the roster how a shared role's worktree is committed and merged, only for a roster that has one", async () => {
    vi.mocked(readSavedFleetTypes).mockResolvedValue({ types: [AUDIT, { ...AUDIT, id: "t-own", name: "Own", roles: [JOURNEY] }] });
    await addFleet({ typeId: "t-audit" });
    const shared = 'A role with "Worktree: shared" puts its agents of one phase in one worktree and branch, made by the first of them: they write and never commit.';
    for (const reader of ["fleet", "manager"] as const) {
      const block = await fleetTypeBlock("chef", reader, "claude");
      expect(block).toContain(shared);
      expect(block?.split(shared)).toHaveLength(2);
      // Under the roster, its last line.
      const at = lines(block).findIndex((line) => line.startsWith(shared));
      expect(lines(block)[at - 1]).toMatch(/^- .*Worktree: (own|shared)\.$/);
      expect(lines(block)[at + 1] ?? "").toBe("");
      expect(block).not.toContain("For now no worktree is shared");
    }
    nodesStore.setState({ nodes: {} });
    await addFleet({ typeId: "t-own" });
    expect(await fleetTypeBlock("chef", "fleet", "claude")).not.toContain(shared);
  });

  it("stays compact for Design audit, its largest template, read every turn: its whole playbook, twelve roles, five phases", async () => {
    const template = designAuditTemplate.type;
    const type: FleetType = {
      ...template,
      id: "t-design",
      description: "A rendered, multi-skill design and UX audit.",
      roles: template.roles.map(({ presetTemplateId, ...role }) => ({ ...role, presetId: presetTemplateId })),
      templateId: designAuditTemplate.id,
    };
    repoHas(template.roles.flatMap((role) => (role.presetTemplateId ? [{ ...AUDITOR_KIT, id: role.presetTemplateId, name: `${role.name} kit` }] : [])));
    vi.mocked(readSavedFleetTypes).mockResolvedValue({ types: [type] });
    await addFleet({ typeId: "t-design" });
    const fleet = (await fleetTypeBlock("chef", "fleet", "claude")) ?? "";
    const manager = (await fleetTypeBlock("chef", "manager", "claude")) ?? "";
    expect(fleet).toContain(template.playbook.trim());
    expect(fleet.split("\n").filter((line) => line.startsWith("- ")).length).toBeGreaterThanOrEqual(template.roles.length);
    expect(fleet).toContain('A role with "Worktree: shared" puts its agents of one phase in one worktree');
    expect(fleet).not.toContain("For now no worktree is shared");
    // About 9,000 characters (some 2,300 tokens) for the whole type, the playbook half of it: kept under 11,000 for each reader.
    expect(fleet.length).toBeLessThan(11_000);
    expect(manager.length).toBeLessThan(11_000);
  });

  it("is nothing on a Generic fleet: its prompts stay as they were", async () => {
    await addFleet();
    expect(await fleetTypeBlock("chef", "fleet", "claude")).toBeUndefined();
    expect(await fleetTypeBlock("chef", "manager", "codex")).toBeUndefined();
    expect(fleetScratchFolder).not.toHaveBeenCalled();
    expect(readSavedFleetTypes).not.toHaveBeenCalled();
  });

  it("is one line for a type deleted since the fleet was made, and one for types that could not be read", async () => {
    await addFleet({ typeId: "gone" });
    expect(await fleetTypeBlock("chef", "fleet", "claude")).toBe("This fleet was made with a fleet type since deleted: it runs as Generic, with no playbook, roster or phases. Name presets, not roles.");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    fleetTypesStore.setState({ byProject: {}, status: {} });
    vi.mocked(readSavedFleetTypes).mockRejectedValue(new Error("no database"));
    expect(await fleetTypeBlock("chef", "manager", "claude")).toBe("This fleet's type could not be read: it runs as Generic for now, with no playbook, roster or phases. Name presets, not roles.");
  });

  describe("for the Fleet, before the go-ahead", () => {
    const block = async () => {
      await addFleet({ typeId: "t-audit" });
      return (await fleetTypeBlock("chef", "fleet", "claude"))!;
    };

    it("opens with the type's name and description, for the Fleet, and its playbook as written", async () => {
      const text = await block();
      expect(lines(text)[0]).toBe(
        "This fleet's type is Design audit: Audit a UI. The user set it up in advance for this kind of work: plan by its playbook, roster and phases below, and name roles rather than presets.",
      );
      expect(text).toContain("Its playbook:\nCapture, then audit.\nWrite one report per screen.");
    });

    it("lists one line per role: preset (its name, none, or deleted from the repo), level, cap, worktree", async () => {
      const text = await block();
      expect(text).toContain("Its roster. Give the sub-task of a \"new\" agent");
      expect(text).toContain("- Auditor: Audits one screen. Preset: Auditor kit. Level: high. Cap: 2. Worktree: shared.");
      expect(text).toContain("- Journey: Walks a flow. Preset: none. Level: the plan's. Cap: none. Worktree: own.");
      expect(text).toContain("- Reporter: Writes the summary. Preset: none (its preset was deleted from the repo). Level: the plan's. Cap: none. Worktree: own.");
    });

    it("lists the phases in order, a gate quoted and 'No gate.' without one, 'any of the roster' for no roles", async () => {
      const text = await block();
      expect(text).toContain("Its phases, in order");
      expect(text).toContain('1. Capture: Take the captures. Roles: Journey. Gate: "Are these the screens?"');
      expect(text).toContain("2. Audit: Audit each one. Roles: any of the roster. No gate.");
      expect(text.indexOf("1. Capture")).toBeLessThan(text.indexOf("2. Audit"));
    });

    it("says its switches and Max active agents", async () => {
      const text = await block();
      expect(text).toContain("Budgets: targets only, as at night");
      expect(text).toContain("Plan approval: by phase.");
      expect(text).toContain("Max active agents: 6, set by the type (the user may change it).");
    });

    it("says its folders as the type writes them, {mission} explained and {tmp} resolved by Rust (create false)", async () => {
      const text = await block();
      expect(text).toContain("Reports folder: docs/audits/{mission}, {mission} being the mission's slug, known at the go-ahead");
      expect(text).toContain(`Scratch folder, outside the repo: ${TMP}/x/{mission}, {mission} being the mission's slug`);
      expect(fleetScratchFolder).toHaveBeenCalledWith({ project: "C:/code/proj", projectId: "p1", template: "{tmp}/x/{mission}", create: false });
      expect(text).not.toContain("Codex sessions are not granted it");
    });

    it("says why the scratch folder will be refused, when Rust refuses it", async () => {
      vi.mocked(fleetScratchFolder).mockRejectedValue(new Error("It is inside the repo."));
      const text = await block();
      expect(text).toContain("Scratch folder: {tmp}/x/{mission} cannot be used. It is inside the repo. The go-ahead is refused until the user fixes it in Settings › Fleet types.");
      expect(text).not.toContain("Scratch folder, outside the repo");
    });

    it("keeps the type's own template when Rust answers none", async () => {
      vi.mocked(fleetScratchFolder).mockResolvedValue(null);
      expect(await block()).toContain("Scratch folder, outside the repo: {tmp}/x/{mission}, {mission} being");
    });

    it("is, for a mission only planned (a go-ahead refused or undone), still the folders as written", async () => {
      await addFleet({ typeId: "t-audit", mission: { state: "plan", folders: RESOLVED } });
      const text = (await fleetTypeBlock("chef", "fleet", "claude"))!;
      expect(text).toContain("Reports folder: docs/audits/{mission}, {mission} being");
      expect(text).not.toContain("docs/audits/auth");
    });
  });

  describe("after the go-ahead", () => {
    it("says the folders resolved for the mission, and asks Rust nothing", async () => {
      await addFleet({ typeId: "t-audit", mission: { state: "en_cours", folders: RESOLVED } });
      const text = (await fleetTypeBlock("chef", "fleet", "claude"))!;
      expect(text).toContain("Reports folder: docs/audits/auth: each agent commits its report there, on its branch");
      expect(text).toContain(`Scratch folder, outside the repo: ${RESOLVED.scratch}. Every Claude session of the mission may read and write it (--add-dir)`);
      expect(text).not.toContain("{mission} being");
      expect(fleetScratchFolder).not.toHaveBeenCalled();
    });

    it("is the same for the Manager, which also reads the roster in its own words and the type's header for a mission", async () => {
      await addFleet({ typeId: "t-audit", mission: { state: "en_cours", folders: RESOLVED } });
      const text = (await fleetTypeBlock("chef", "manager", "claude"))!;
      expect(lines(text)[0]).toBe("This mission's fleet type is Design audit: Audit a UI. Run the team by its playbook, roster and phases below.");
      expect(text).toContain("Its roster (mission and queue name each task's role; a task whose role is at its cap waits in the queue):");
      expect(text).not.toContain("Its roster. Give the sub-task");
      expect(text).toContain(`Scratch folder, outside the repo: ${RESOLVED.scratch}.`);
    });
  });

  describe("on a team that runs Codex", () => {
    it("names no preset, whatever the roles bring, and says the scratch folder is not granted", async () => {
      await addFleet({ typeId: "t-audit", agent: "codex", mission: { state: "en_cours", folders: RESOLVED } });
      const text = (await fleetTypeBlock("chef", "fleet", "codex"))!;
      expect(text).toContain("- Auditor: Audits one screen. Preset: no preset (Codex). Level: high.");
      expect(text).toContain("- Journey: Walks a flow. Preset: no preset (Codex).");
      expect(text).not.toContain("Auditor kit");
      expect(text).toContain(`Scratch folder, outside the repo: ${RESOLVED.scratch}.`);
      expect(text).toContain("Codex sessions are not granted it: their sandbox may refuse it.");
    });

    it("says it before the go-ahead too", async () => {
      await addFleet({ typeId: "t-audit", agent: "codex" });
      const text = (await fleetTypeBlock("chef", "fleet", "codex"))!;
      expect(text).toContain("{mission} being the mission's slug: dummyPlane makes it at the go-ahead");
      expect(text).toContain("Codex sessions are not granted it");
    });
  });

  describe("of a type with little in it", () => {
    it("leaves out what it lacks: no playbook, phases, folders, Max active agents; the empty roster is told to the Fleet only", async () => {
      await addFleet({ typeId: "t-bare" });
      storeHas(BARE);
      const fleet = (await fleetTypeBlock("chef", "fleet", "claude"))!;
      expect(lines(fleet)[0]).toBe("This fleet's type is Bare. The user set it up in advance for this kind of work: plan by its playbook, roster and phases below, and name roles rather than presets.");
      expect(fleet).toContain("Its roster is empty: plan with presets, as on a Generic fleet.");
      for (const absent of ["Its playbook", "Its phases", "Reports folder", "Scratch folder", "Max active agents"]) expect(fleet).not.toContain(absent);
      expect(fleet).toContain("Budgets: enforced");
      expect(fleet).toContain("Plan approval: the whole plan before anything starts");
      const manager = (await fleetTypeBlock("chef", "manager", "claude"))!;
      expect(manager).not.toContain("roster is empty");
      expect(manager).not.toContain("Its roster");
    });

    it("caps Max active agents at what a mission takes", async () => {
      await addFleet({ typeId: "t-bare" });
      storeHas({ ...BARE, maxActive: 50 });
      expect(await fleetTypeBlock("chef", "fleet", "claude")).toContain("Max active agents: 8,");
    });
  });
});

describe("the block a session reads after its role", () => {
  it("is the Fleet's own for its node, and a Manager's for the mission it runs", async () => {
    await addFleet({ typeId: "t-audit" });
    await nodesStore.getState().create("m1", { workspaceId: "w1", kind: "terminal", payload: agentTerminal({ name: "Manager", role: "manager", fleet: "chef" }) });
    const own = await typeBlockFor("chef", { agent: "claude", role: undefined, fleet: undefined });
    expect(own).toContain("This fleet's type is Design audit");
    const manager = await typeBlockFor("m1", { agent: "claude", role: "manager", fleet: "chef" });
    expect(manager).toContain("This mission's fleet type is Design audit");
  });

  it("is undefined, and not a promise, for any other terminal, and for a Generic fleet's own and its Manager's", async () => {
    await addFleet();
    await nodesStore.getState().create("m1", { workspaceId: "w1", kind: "terminal", payload: agentTerminal({ name: "Manager", role: "manager", fleet: "chef" }) });
    await nodesStore.getState().create("t1", { workspaceId: "w1", kind: "terminal", payload: agentTerminal() });
    expect(typeBlockFor("chef", { agent: "claude", role: undefined, fleet: undefined })).toBeUndefined();
    expect(typeBlockFor("m1", { agent: "claude", role: "manager", fleet: "chef" })).toBeUndefined();
    expect(typeBlockFor("t1", { agent: "claude", role: undefined, fleet: undefined })).toBeUndefined();
    expect(typeBlockFor("t1", { agent: "claude", role: undefined, fleet: "chef" })).toBeUndefined();
    expect(readSavedFleetTypes).not.toHaveBeenCalled();
  });

  it("is undefined for an agent of a typed mission that is not its Manager", async () => {
    await addFleet({ typeId: "t-audit" });
    await nodesStore.getState().create("t1", { workspaceId: "w1", kind: "terminal", payload: agentTerminal({ fleet: "chef" }) });
    expect(typeBlockFor("t1", { agent: "claude", role: undefined, fleet: "chef" })).toBeUndefined();
    expect(typeBlockFor("t1", { agent: "claude", role: undefined, fleet: undefined })).toBeUndefined();
  });

  it("is the same words for Codex, which reads them in its profile", async () => {
    await addFleet({ typeId: "t-audit", agent: "codex" });
    expect(await typeBlockFor("chef", { agent: "codex", role: undefined, fleet: undefined })).toContain("Preset: no preset (Codex).");
  });
});

describe("what each agent of a typed mission is told beyond its sub-task", () => {
  const read = (type: FleetType = AUDIT): FleetTypeRead => ({ kind: "type", type, projectId: "p1" });
  const mission = (folders?: Mission["folders"]): Mission => ({ state: "en_cours", maxAgents: 4, members: [], ...(folders ? { folders } : {}) });
  const own = "This worktree is yours alone: commit your work on your branch.";

  it("is nothing on Generic, and nothing for a type deleted or not read", () => {
    for (const none of [GENERIC_READ, { kind: "deleted" }, { kind: "unread" }] as const) {
      expect(typedBriefNote(none, mission(RESOLVED), { role: { name: "Auditor" } }, "claude")).toBe("");
    }
  });

  it("is, in order, its role and what it does, where it commits its report, the scratch folder and its commit rule", () => {
    const note = typedBriefNote(read(), mission(RESOLVED), { role: { name: "auditor", maxAtOnce: 2 } }, "claude");
    expect(note).toBe(
      `Your role: auditor (Audits one screen). Commit your report under docs/audits/auth. Scratch folder, outside the repo and shared with the mission's agents: ${RESOLVED.scratch} (what nobody keeps goes there; never copy it into the repo). ${own}`,
    );
  });

  it("leaves out the role of a task with none, and the folders a mission lacks: the commit rule alone", () => {
    expect(typedBriefNote(read(), mission(), {}, "claude")).toBe(own);
    expect(typedBriefNote(read(), mission({ reports: "docs/audits/auth" }), {}, "claude")).toBe(`Commit your report under docs/audits/auth. ${own}`);
    expect(typedBriefNote(read(), mission({ scratch: RESOLVED.scratch }), {}, "claude")).toContain(`Scratch folder, outside the repo and shared with the mission's agents: ${RESOLVED.scratch}`);
    expect(typedBriefNote(read(), mission({ scratch: RESOLVED.scratch }), {}, "claude")).not.toContain("Commit your report");
  });

  it("tells a Codex agent that its scratch folder is not granted", () => {
    const note = typedBriefNote(read(), mission(RESOLVED), {}, "codex");
    expect(note).toContain("(what nobody keeps goes there; never copy it into the repo). Codex is not granted it: if your sandbox refuses it, say so in your report.");
    expect(typedBriefNote(read(), mission(RESOLVED), {}, "claude")).not.toContain("Codex is not granted it");
    expect(typedBriefNote(read(), mission({ reports: "docs/a" }), {}, "codex")).not.toContain("Codex is not granted it");
  });

  it("cuts the role's description to one line and drops its closing stop", () => {
    const multi: FleetType = { ...AUDIT, roles: [role("Auditor", { description: "Audits one\nscreen.\n  Carefully!" })] };
    expect(typedBriefNote(read(multi), mission(), { role: { name: "Auditor" } }, "claude")).toBe(`Your role: Auditor (Audits one screen. Carefully).`.concat(` ${own}`));
  });

  it("names the role alone when the type no longer has it (renamed or removed since the task was planned)", () => {
    expect(typedBriefNote(read(), mission(), { role: { name: "Ghost" } }, "claude")).toBe(`Your role: Ghost. ${own}`);
    const bare: FleetType = { ...AUDIT, roles: [role("Auditor", { description: "" })] };
    expect(typedBriefNote(read(bare), mission(), { role: { name: "Auditor" } }, "claude")).toBe(`Your role: Auditor. ${own}`);
  });

  it("tells a shared role's agent to write its report and never commit, and an own role's to commit it", () => {
    expect(sharesWorktree({ name: "Auditor", shared: true })).toBe(true);
    expect(sharesWorktree({ name: "Journey" })).toBe(false);
    expect(sharesWorktree(undefined)).toBe(false);
    const note = typedBriefNote(read(), mission(RESOLVED), { role: { name: "Auditor", maxAtOnce: 2, shared: true } }, "claude");
    expect(note).toContain(`Write your report under ${RESOLVED.reports}.`);
    expect(note).not.toContain("Commit your report");
    expect(note.endsWith("This worktree is shared with your role's agents of this phase: write your files but never commit, and tell any sub-agent you open here never to commit either; dummyPlane commits what you all wrote once the last of you reported.")).toBe(true);
    const ownNote = typedBriefNote(read(), mission(RESOLVED), { role: { name: "Journey" } }, "claude");
    expect(ownNote).toContain(`Commit your report under ${RESOLVED.reports}.`);
    expect(ownNote.endsWith(own)).toBe(true);
  });
});
