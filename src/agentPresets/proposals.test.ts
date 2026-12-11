// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { applyProposal, MAX_PROPOSALS, presetProposalsStore, propose, proposalById, proposalsOf, resetProposals, withdraw, type ProposalInput, type PresetProposal } from "./proposals";
import { agentPresetsStore, BLANK_PRESET, PresetError, type PresetErrorCode } from "./store";
import type { AgentPreset, CarriedMcpServer } from "./types";

/** An agent's proposals, held in memory and checked as the write will be: nothing is saved until one is applied. */

/** Every IPC call made, in order. */
let calls: string[];

const preset = (name: string, extra: Partial<AgentPreset> = {}): AgentPreset => ({ ...BLANK_PRESET, id: `id-${name.toLowerCase()}`, name, ...extra });
const FRONTEND = preset("Frontend", { model: "opus", skills: ["impeccable"], instructions: "Shoot the page." });

function repoHas(presets: AgentPreset[]) {
  agentPresetsStore.setState({ byProject: { p1: { presets, defaultId: null, subagentDefaultId: null } }, status: { p1: "ready" }, deleted: {}, version: 0 });
}
const presets = () => agentPresetsStore.getState().list("p1");

const server = (name: string, command = "npx"): CarriedMcpServer => ({ name, command, args: [], env: {} });

const createInput = (name = "Backend", change: ProposalInput["change"] = {}, extra: Partial<ProposalInput> = {}): ProposalInput => ({
  projectId: "p1",
  agentId: "a1",
  agentName: "Rowan",
  kind: "create",
  presetName: name,
  change: { name, ...change },
  reason: "The repo needs it.",
  sources: [],
  ...extra,
});
const updateInput = (change: ProposalInput["change"], extra: Partial<ProposalInput> = {}): ProposalInput => ({
  projectId: "p1",
  agentId: "a1",
  agentName: "Rowan",
  kind: "update",
  presetId: FRONTEND.id,
  presetName: FRONTEND.name,
  change,
  reason: "Better.",
  sources: [],
  ...extra,
});

/** Proposes, expecting it kept. */
function kept(input: ProposalInput): { proposal: PresetProposal; replaced: boolean } {
  const result = propose(input);
  if ("tooMany" in result) throw new Error("tooMany");
  return result;
}

function code(run: () => unknown): PresetErrorCode | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof PresetError) return error.code;
    throw error;
  }
  return undefined;
}

beforeEach(() => {
  calls = [];
  mockIPC((cmd) => {
    calls.push(cmd);
    return null;
  });
  resetProposals();
  repoHas([FRONTEND]);
});
afterEach(() => clearMocks());

describe("propose", () => {
  it("keeps the proposal and saves nothing", () => {
    const { proposal, replaced } = kept(createInput("Backend", { model: "sonnet" }));
    expect(replaced).toBe(false);
    expect(proposal).toMatchObject({ agentId: "a1", kind: "create", presetName: "Backend", change: { name: "Backend", model: "sonnet" } });
    expect(proposal.id).toBeTruthy();
    expect(proposal.at).toBeGreaterThan(0);
    expect(proposalsOf("p1")).toEqual([proposal]);
    expect(proposalById(proposal.id)).toBe(proposal);
    expect(proposalsOf("p2")).toEqual([]);
    expect(presets()).toEqual([FRONTEND]);
    expect(calls).not.toContain("set_setting");
  });

  it("replaces the same agent's proposal of the same new name, whatever its case", () => {
    const first = kept(createInput("Backend"));
    const second = kept(createInput("backend ", { model: "opus" }));
    expect(second.replaced).toBe(true);
    expect(proposalsOf("p1")).toEqual([second.proposal]);
    expect(proposalById(first.proposal.id)).toBeUndefined();
  });

  it("replaces the same agent's change of the same preset", () => {
    kept(updateInput({ model: "sonnet" }));
    const second = kept(updateInput({ model: "haiku" }));
    expect(second.replaced).toBe(true);
    expect(proposalsOf("p1")).toEqual([second.proposal]);
  });

  it("keeps both of two agents, and a create beside an update", () => {
    kept(createInput("Backend"));
    expect(kept(createInput("Backend", {}, { agentId: "a2" })).replaced).toBe(false);
    expect(kept(updateInput({ model: "sonnet" })).replaced).toBe(false);
    expect(kept(updateInput({ model: "haiku" }, { agentId: "a2" })).replaced).toBe(false);
    expect(proposalsOf("p1")).toHaveLength(4);
  });

  it.each<[string, ProposalInput, PresetErrorCode]>([
    ["a name taken, whatever its case", createInput(" frontend "), "nameTaken"],
    ["a blank name", createInput("  "), "blankName"],
    ["a carried server named dummyplane", createInput("B", { carriedMcpServers: [server("dummyplane")] }), "reservedServerName"],
    ["a carried server named claude-in-chrome", createInput("B", { carriedMcpServers: [server("Claude-In-Chrome")] }), "reservedServerName"],
    ["one server twice", createInput("B", { carriedMcpServers: [server("web"), server("WEB")] }), "serverTwice"],
    ["a server without a command", createInput("B", { carriedMcpServers: [server("web", " ")] }), "blankServer"],
    ["a change of a preset that is gone", updateInput({ model: "sonnet" }, { presetId: "id-gone" }), "notFound"],
  ])("refuses %s, keeping nothing", (_what, input, expected) => {
    expect(code(() => propose(input))).toBe(expected);
    expect(proposalsOf("p1")).toEqual([]);
  });

  it("refuses past the most a project keeps waiting, though a replacement and another project still pass", () => {
    for (let i = 0; i < MAX_PROPOSALS; i += 1) kept(createInput(`Preset ${i}`));
    expect(propose(createInput("One more"))).toEqual({ tooMany: true });
    expect(proposalsOf("p1")).toHaveLength(MAX_PROPOSALS);

    expect(kept(createInput("Preset 3", { model: "opus" })).replaced).toBe(true);
    expect(proposalsOf("p1")).toHaveLength(MAX_PROPOSALS);

    agentPresetsStore.setState((s) => ({ byProject: { ...s.byProject, p2: { presets: [], defaultId: null, subagentDefaultId: null } }, status: { ...s.status, p2: "ready" } }));
    expect(kept(createInput("Elsewhere", {}, { projectId: "p2" })).replaced).toBe(false);
    expect(presetProposalsStore.getState().proposals).toHaveLength(MAX_PROPOSALS + 1);
  });
});

describe("withdraw", () => {
  it("takes the proposal off once, and gives it back", () => {
    const { proposal } = kept(createInput());
    const other = kept(createInput("Other")).proposal;
    expect(withdraw(proposal.id)).toEqual(proposal);
    expect(proposalsOf("p1")).toEqual([other]);
    expect(withdraw(proposal.id)).toBeUndefined();
  });
});

describe("applyProposal", () => {
  it("creates the preset with the proposal's fields and takes the proposal off", async () => {
    const change = { model: "sonnet", effort: "high" as const, permission: "edits" as const, skills: ["deploy"], plugins: ["x@y"], mcpServers: ["github"], subagents: ["Explore"], carriedMcpServers: [server("web")], instructions: "Test." };
    const { proposal } = kept(createInput("Backend", change));
    const { saved, before } = await applyProposal(proposal.id);
    expect(before).toBeUndefined();
    expect(saved).toMatchObject({ name: "Backend", agent: "claude", ...change });
    expect(presets()).toEqual([FRONTEND, saved]);
    expect(proposalsOf("p1")).toEqual([]);
    expect(calls).toContain("set_setting");
  });

  it("changes the preset as it stands now, keeping what the user changed since and the proposal did not touch", async () => {
    const { proposal } = kept(updateInput({ model: "sonnet" }));
    await agentPresetsStore.getState().update("p1", FRONTEND.id, { instructions: "The user's own words." });
    const { saved, before } = await applyProposal(proposal.id);
    expect(saved).toMatchObject({ model: "sonnet", instructions: "The user's own words.", skills: ["impeccable"] });
    expect(before).toMatchObject({ model: "opus", instructions: "The user's own words." });
    expect(presets()).toEqual([saved]);
    expect(proposalsOf("p1")).toEqual([]);
  });

  it("keeps the proposal when the name was taken since", async () => {
    const { proposal } = kept(createInput("Backend"));
    const theirs = await agentPresetsStore.getState().create("p1", { name: "backend" });
    await expect(applyProposal(proposal.id)).rejects.toMatchObject({ name: "PresetError", code: "nameTaken" });
    expect(proposalById(proposal.id)).toEqual(proposal);
    expect(presets()).toEqual([FRONTEND, theirs]);
  });

  it("keeps the proposal when its preset was deleted since", async () => {
    const { proposal } = kept(updateInput({ model: "sonnet" }));
    await agentPresetsStore.getState().delete("p1", FRONTEND.id);
    await expect(applyProposal(proposal.id)).rejects.toMatchObject({ code: "notFound" });
    expect(proposalById(proposal.id)).toEqual(proposal);
    expect(presets()).toEqual([]);
  });

  it("refuses a proposal that no longer waits", async () => {
    await expect(applyProposal("nothing")).rejects.toMatchObject({ code: "notFound" });
  });
});
