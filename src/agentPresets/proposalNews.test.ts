// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { agentChanged, type AgentChange } from "@/agents/agentChanges";
import { messages } from "@/i18n";
import { logError, toastError } from "@/lib/errorToast";
import { presetMessages } from "@/mcp/presetMessages";
import { notify } from "@/mission/events";
import { recordNotification } from "@/notifications/capture";
import { openLibrary } from "@/libraryPage/libraryPageStore";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { decideProposal, toldProposed } from "./proposalNews";
import { propose, proposalById, proposalsOf, resetProposals, type PresetProposal, type ProposalInput } from "./proposals";
import { presetsIntentStore } from "./presetsIntentStore";
import { agentPresetsStore, BLANK_PRESET } from "./store";
import type { AgentPreset } from "./types";

/** What the user is told of an agent's proposal, what their answer does, and what the agent hears of it. */

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }) }));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
vi.mock("@/agents/agentChanges", () => ({ agentChanged: vi.fn() }));
vi.mock("@/notifications/capture", () => ({ recordNotification: vi.fn() }));
vi.mock("@/lib/errorToast", () => ({ toastError: vi.fn(), logError: vi.fn() }));
vi.mock("@/libraryPage/libraryPageStore", async (real) => ({ ...(await real<typeof import("@/libraryPage/libraryPageStore")>()), openLibrary: vi.fn() }));

const told = () => messages(presetMessages).told;

const FRONTEND: AgentPreset = { ...BLANK_PRESET, id: "id-frontend", name: "Frontend", model: "opus", skills: ["impeccable"], instructions: "Shoot the page." };
const presets = () => agentPresetsStore.getState().list("p1");

async function addAgent(id = "a1", state: "running" | "exited" | null = "running") {
  await nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { title: "", name: "Rowan", agent: "claude", cwd: "C:/code", shell: "default", command: "" } });
  if (state) terminalStatusStore.getState().set(id, { state } as never);
}

function proposed(input: Partial<ProposalInput> & Pick<ProposalInput, "kind">): PresetProposal {
  const create = input.kind === "create";
  const result = propose({
    projectId: "p1",
    agentId: "a1",
    agentName: "Rowan",
    presetId: create ? undefined : FRONTEND.id,
    presetName: create ? "Backend" : "Frontend",
    change: create ? { name: "Backend", model: "sonnet" } : { model: "sonnet", skills: ["deploy"] },
    reason: "Because.",
    sources: [],
    ...input,
  });
  if ("tooMany" in result) throw new Error("tooMany");
  return result.proposal;
}

const change = () => vi.mocked(agentChanged).mock.calls[0][0] as AgentChange;
const undo = async () => await change().undo!();

beforeEach(async () => {
  mockIPC(() => null);
  vi.clearAllMocks();
  resetProposals();
  presetsIntentStore.setState({ intent: null });
  nodesStore.setState({ nodes: {} });
  for (const id of Object.keys(terminalStatusStore.getState().statuses)) terminalStatusStore.getState().remove(id);
  agentPresetsStore.setState({ byProject: { p1: { presets: [FRONTEND], defaultId: null, subagentDefaultId: null } }, status: { p1: "ready" }, deleted: {}, version: 0 });
  await addAgent();
});
afterEach(() => clearMocks());

describe("toldProposed", () => {
  it("records an unread question at the agent's node, and toasts with a Review that opens the proposal", () => {
    const proposal = proposed({ kind: "create" });
    toldProposed(proposal, false);
    const text = "Rowan proposes a preset, Backend";

    expect(recordNotification).toHaveBeenCalledExactlyOnceWith({ type: "question", kind: "info", title: text, description: "Nothing changes until you apply it", context: { nodeId: "a1", workspaceId: "w1" }, standalone: true });
    // It asks, so it stays until answered.
    expect(toast).toHaveBeenCalledExactlyOnceWith(text, expect.objectContaining({ id: "preset-proposal:a1", duration: Infinity, description: "Nothing changes until you apply it", action: { label: "Review", onClick: expect.any(Function) } }));

    expect(openLibrary).not.toHaveBeenCalled();
    const options = vi.mocked(toast).mock.calls[0][1] as unknown as { action: { onClick: () => void } };
    options.action.onClick();
    expect(presetsIntentStore.getState().intent).toEqual({ kind: "proposal", projectId: "p1", proposalId: proposal.id });
    expect(openLibrary).toHaveBeenCalledExactlyOnceWith("presets");
  });

  it("words a change as one, and has no place to point at once the node is gone", () => {
    const proposal = proposed({ kind: "update" });
    nodesStore.setState({ nodes: {} });
    toldProposed(proposal, true);
    expect(recordNotification).toHaveBeenCalledWith(expect.objectContaining({ title: "Rowan proposes changes to Frontend", context: null }));
  });

  it("never throws", () => {
    vi.mocked(toast).mockImplementationOnce(() => {
      throw new Error("no toaster");
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(() => toldProposed(proposed({ kind: "create" }), false)).not.toThrow();
    warn.mockRestore();
  });
});

describe("decline", () => {
  it.each(["create", "update"] as const)("drops a proposed %s and tells the running agent", async (kind) => {
    const proposal = proposed({ kind });
    await decideProposal(proposal.id, "decline");
    expect(proposalsOf("p1")).toEqual([]);
    const line = kind === "create" ? told().declinedCreate("Backend") : told().declinedUpdate("Frontend");
    expect(notify).toHaveBeenCalledExactlyOnceWith("a1", line);
    expect(presets()).toEqual([FRONTEND]);
    expect(agentChanged).not.toHaveBeenCalled();
  });

  it.each([
    ["a stopped agent", () => terminalStatusStore.getState().set("a1", { state: "exited" } as never)],
    ["an agent never started", () => terminalStatusStore.getState().remove("a1")],
    ["a closed agent", () => nodesStore.setState({ nodes: {} })],
  ])("types nothing to %s, and still drops it", async (_what, arrange) => {
    const proposal = proposed({ kind: "create" });
    arrange();
    await decideProposal(proposal.id, "decline");
    expect(notify).not.toHaveBeenCalled();
    expect(proposalsOf("p1")).toEqual([]);
  });

  it("does nothing for a proposal answered already", async () => {
    await decideProposal("nothing", "decline");
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("apply", () => {
  it("saves a new preset, tells the agent, and shows the change with an Undo that takes it away", async () => {
    const proposal = proposed({ kind: "create" });
    await decideProposal(proposal.id, "apply");

    expect(presets().map((p) => p.name)).toEqual(["Frontend", "Backend"]);
    expect(proposalsOf("p1")).toEqual([]);
    expect(notify).toHaveBeenCalledExactlyOnceWith("a1", told().appliedCreate("Backend"));
    expect(agentChanged).toHaveBeenCalledExactlyOnceWith({ agentId: "a1", workspaceId: "w1", text: { who: "Rowan", what: "Backend", did: "its new preset is saved" }, undo: expect.any(Function) });

    expect(await undo()).toEqual({ done: true });
    expect(presets()).toEqual([FRONTEND]);
  });

  it("saves a change, with an Undo that restores the preset as it was", async () => {
    const proposal = proposed({ kind: "update", change: { name: "Web", model: null, skills: ["deploy"] } });
    await decideProposal(proposal.id, "apply");

    expect(presets()).toEqual([{ ...FRONTEND, name: "Web", model: null, skills: ["deploy"] }]);
    expect(notify).toHaveBeenCalledExactlyOnceWith("a1", told().appliedUpdate("Web"));
    expect(change().text).toEqual({ who: "Rowan", what: "Web", did: "its proposal is applied" });

    expect(await undo()).toEqual({ done: true });
    expect(presets()).toEqual([FRONTEND]);
  });

  it.each(["create", "update"] as const)("keeps what the user changed since a %s: the Undo says why and touches nothing", async (kind) => {
    await decideProposal(proposed({ kind }).id, "apply");
    const saved = presets()[presets().length - 1];
    await agentPresetsStore.getState().update("p1", saved.id, { instructions: "Mine now." });
    const stands = presets();

    expect(await undo()).toEqual({ done: false, why: "Changed since" });
    expect(presets()).toEqual(stands);
  });

  it.each(["default", "subagent"] as const)("keeps a new preset the user made the %s default since: the Undo says why", async (which) => {
    await decideProposal(proposed({ kind: "create" }).id, "apply");
    const saved = presets()[presets().length - 1];
    const store = agentPresetsStore.getState();
    await (which === "default" ? store.setDefault("p1", saved.id) : store.setSubagentDefault("p1", saved.id));

    expect(await undo()).toEqual({ done: false, why: "It is a default now" });
    expect(presets().map((p) => p.id)).toContain(saved.id);
  });

  it("says the preset is gone when it was deleted since", async () => {
    await decideProposal(proposed({ kind: "update" }).id, "apply");
    await agentPresetsStore.getState().delete("p1", FRONTEND.id);
    expect(await undo()).toEqual({ done: false, why: "The preset is gone" });
    expect(presets()).toEqual([]);
  });

  it("still shows the change of an agent stopped since, but types nothing into it", async () => {
    const proposal = proposed({ kind: "create" });
    terminalStatusStore.getState().set("a1", { state: "exited" } as never);
    await decideProposal(proposal.id, "apply");
    expect(notify).not.toHaveBeenCalled();
    expect(agentChanged).toHaveBeenCalledTimes(1);
  });

  it("tells the change in a plain toast once the agent is closed", async () => {
    const proposal = proposed({ kind: "create" });
    nodesStore.setState({ nodes: {} });
    await decideProposal(proposal.id, "apply");
    expect(presets()).toHaveLength(2);
    expect(agentChanged).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledExactlyOnceWith("Backend", { id: "preset-proposal:a1", description: "Rowan · its new preset is saved" });
  });

  it("toasts a refusal of the store, keeps the proposal and tells the agent nothing", async () => {
    const proposal = proposed({ kind: "create" });
    await agentPresetsStore.getState().create("p1", { name: "Backend" });
    await decideProposal(proposal.id, "apply");

    // The store's refusal in words under the title; its code goes to the log alone.
    expect(toastError).toHaveBeenCalledExactlyOnceWith("Could not apply the proposal", { next: "Another preset is already named Backend" });
    expect(logError).toHaveBeenCalledExactlyOnceWith("Could not apply the proposal", expect.objectContaining({ code: "nameTaken" }));
    expect(proposalById(proposal.id)).toEqual(proposal);
    expect(presets()).toHaveLength(2);
    expect(notify).not.toHaveBeenCalled();
    expect(agentChanged).not.toHaveBeenCalled();
  });
});
