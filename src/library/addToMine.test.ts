// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { agentPresetsStore } from "@/agentPresets/store";
import type { AgentPreset } from "@/agentPresets/types";
import { fleetTypesStore } from "@/fleetTypes/store";
import { addToMine, lookAtCopy } from "./addToMine";
import { libraryItem } from "./testItem";
import type { Copied } from "./types";

let copied: Copied | null;
const asked = vi.fn();
vi.mock("./ipc", () => ({ approvedCopy: (...args: unknown[]) => (asked(...args), Promise.resolve(copied)) }));
vi.mock("@/agentPresets/ipc", async (original) => ({ ...(await original<object>()), readSavedPresets: vi.fn(() => Promise.resolve(null)), savePresets: vi.fn(() => Promise.resolve()) }));
vi.mock("@/fleetTypes/ipc", async (original) => ({ ...(await original<object>()), readSavedFleetTypes: vi.fn(() => Promise.resolve(null)), saveFleetTypes: vi.fn(() => Promise.resolve()) }));

const P = "p1";
const preset = (over: Partial<AgentPreset> = {}): AgentPreset => ({
  id: "shared:preset:reviewer", name: "Reviewer", agent: "claude", model: "opus", effort: null, permission: "edits",
  skills: ["dummyplane:steps"], plugins: ["kit@market"], mcpServers: ["search", "claude-in-chrome"], subagents: [],
  carriedMcpServers: [{ name: "docs", command: "npx", args: ["docs-mcp"], env: { TOKEN: "", MODE: "read" } }], instructions: "Read it all.", ...over,
});
const TOKEN = [{ server: "docs", name: "TOKEN" }];
const role = (name: string, presetId: string | null) => ({ name, description: "", presetId, level: null, maxAtOnce: null, isolation: "own" as const });
const fleet = { id: "shared:fleet:audit", name: "Audit", description: "", playbook: "", roles: [role("Critic", "shared:preset:reviewer"), role("Second", "shared:preset:reviewer"), role("Free", null)], phases: [], switches: { budgets: "enforced" as const, planApproval: "phase" as const }, maxActive: null, reportsFolder: "", scratchFolder: "", templateId: null };
const own = () => agentPresetsStore.getState().list(P);

beforeEach(() => {
  asked.mockClear();
  copied = { presets: [{ key: "reviewer", content: preset(), missingValues: TOKEN }], fleet: null };
  agentPresetsStore.setState({ byProject: { [P]: { presets: [], defaultId: null, subagentDefaultId: null } }, status: { [P]: "ready" } });
  fleetTypesStore.setState({ byProject: { [P]: { types: [] } }, status: { [P]: "ready" } });
});

describe("adding a shared preset to one's own", () => {
  it("shows all it gives and saves nothing, then adds just that under an id of its own", async () => {
    const shown = (await lookAtCopy(P, libraryItem("preset", "reviewer"), "D:/profile"))!;
    expect(asked).toHaveBeenCalledWith(P, expect.objectContaining({ kind: "preset", key: "reviewer" }), "f".repeat(64), "D:/profile");
    expect(shown.presets[0]).toMatchObject({ name: "Reviewer", mine: null, fill: TOKEN });
    expect(shown.presets[0].gives).toMatchObject({ permission: "edits", model: "opus", chrome: true, servers: ["search"], plugins: ["kit@market"], carried: [{ command: "npx", args: ["docs-mcp"] }] });
    expect(own()).toEqual([]);

    const added = await addToMine(shown);
    expect(added).toMatchObject({ kind: "preset", name: "Reviewer", presets: [], fill: [{ preset: "Reviewer", server: "docs", name: "TOKEN" }] });
    expect(own()).toEqual([{ ...preset(), id: added.id }]);
    expect(added.id).not.toContain("shared:");
  });

  it("replaces none of the user's: another of that name gets it a new one, also when it came since", async () => {
    await agentPresetsStore.getState().create(P, { name: "reviewer", instructions: "Mine." });
    const shown = (await lookAtCopy(P, libraryItem("preset", "reviewer")))!;
    expect(shown.presets[0].name).toBe("Reviewer (2)");
    await agentPresetsStore.getState().create(P, { name: "Reviewer (2)" });
    const added = await addToMine(shown);
    expect(own()).toHaveLength(3);
    expect(own()[0]).toMatchObject({ name: "reviewer", instructions: "Mine." });
    expect(added.name).not.toBe("Reviewer (2)");
  });

  it("finds one added before, its values filled in, and makes no second", async () => {
    const first = await addToMine((await lookAtCopy(P, libraryItem("preset", "reviewer")))!);
    const servers = [{ ...preset().carriedMcpServers[0], env: { TOKEN: "filled", MODE: "read" } }];
    await agentPresetsStore.getState().update(P, first.id, { carriedMcpServers: servers });
    const again = (await lookAtCopy(P, libraryItem("preset", "reviewer")))!;
    expect(again.presets[0].mine).toBe(first.id);
    expect((await addToMine(again)).id).toBe(first.id);
    expect(own()).toHaveLength(1);
    expect(own()[0].carriedMcpServers).toEqual(servers);
    // Another program behind the same name is another preset.
    await agentPresetsStore.getState().update(P, first.id, { carriedMcpServers: [{ ...servers[0], command: "node" }] });
    expect((await lookAtCopy(P, libraryItem("preset", "reviewer")))!.presets[0].mine).toBeNull();
  });

  it("gives nothing that is not approved as it stands, held, or no preset nor fleet type", async () => {
    copied = null;
    expect(await lookAtCopy(P, libraryItem("preset", "reviewer"))).toBeNull();
    asked.mockClear();
    expect(await lookAtCopy(P, libraryItem("preset", "reviewer", { fingerprint: null }))).toBeNull();
    expect(await lookAtCopy(P, libraryItem("skill", "steps"))).toBeNull();
    expect(asked).not.toHaveBeenCalled();
  });

  it("adds nothing while the user's own cannot be read", async () => {
    agentPresetsStore.setState({ byProject: {}, status: { [P]: "error" }, load: () => Promise.resolve({ presets: [], defaultId: null, subagentDefaultId: null }) });
    await expect(lookAtCopy(P, libraryItem("preset", "reviewer"))).rejects.toThrow("notRead");
  });
});

describe("adding a shared fleet type to one's own", () => {
  it("brings the presets its roles name, each once, and the roles run on those", async () => {
    copied = { presets: [{ key: "reviewer", content: preset(), missingValues: TOKEN }], fleet };
    const shown = (await lookAtCopy(P, libraryItem("fleet", "audit")))!;
    expect(shown.fleet?.name).toBe("Audit");
    const added = await addToMine(shown);
    expect(added).toMatchObject({ kind: "fleet", name: "Audit", presets: ["Reviewer"] });
    const [made] = own();
    expect(fleetTypesStore.getState().get(P, added.id)!.roles.map((one) => one.presetId)).toEqual([made.id, made.id, null]);
  });

  it("adds no type with a role whose preset did not come: it would run with everything", async () => {
    copied = { presets: [], fleet };
    await expect(addToMine((await lookAtCopy(P, libraryItem("fleet", "audit")))!)).rejects.toThrow("Critic");
    expect(fleetTypesStore.getState().list(P)).toEqual([]);
  });
});
