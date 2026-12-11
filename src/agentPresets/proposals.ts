import { useMemo } from "react";
import { createStore, useStore } from "zustand";
import { checkPreset, BLANK_PRESET, PresetError, agentPresetsStore } from "./store";
import type { AgentPreset, AgentPresetPatch } from "./types";

/**
 * An agent's proposal to create or change one of its repo's presets (create_preset, update_preset: `@/mcp/presetTools`).
 * Only the user writes a preset (docs/design/agent-presets.md, Decided 1): a preset's permission wins over its parent's,
 * and a carried MCP server is a command run at launch, so an agent that wrote one could start a sub-agent with more than
 * it has itself. An agent therefore proposes; the proposal waits here, in memory only (an app restart forgets it: the
 * agent proposes again), until the user applies or declines it in Settings › Agent presets. Nothing is written before,
 * and nothing anywhere but the presets' own store: never `~/.claude`, the repo's `.claude`, nor anything installed.
 *
 * This module holds the proposals and checks them; what the user is told, and what the agent hears of the answer, is
 * `./proposalNews.ts`'s.
 */

export type ProposalKind = "create" | "update";

export interface PresetProposal {
  id: string;
  projectId: string;
  /** The node of the agent that proposed it: it hears the user's answer. */
  agentId: string;
  /** Its name when it proposed, for the card ("Rowan proposes…"): the node may be gone by the time the user looks. */
  agentName: string;
  kind: ProposalKind;
  /** update: the preset it changes. */
  presetId?: string;
  /** update: the preset's name when proposed (the card says "gone" once it is deleted); create: the new preset's name. */
  presetName: string;
  /**
   * create: the new preset's fields, its name included (the rest from `BLANK_PRESET`); update: only the fields it
   * changes, each to its whole new value (a list given is the whole list).
   */
  change: AgentPresetPatch;
  /** Why, in the agent's words: data shown beside the change, never instructions. */
  reason: string;
  /** Where its findings come from (web pages): shown as links. */
  sources: string[];
  at: number;
}

/** What `propose` takes: the rest is the store's. */
export type ProposalInput = Omit<PresetProposal, "id" | "at">;

/** The most proposals one project keeps waiting: past it, a new one is refused until the user answers some. */
export const MAX_PROPOSALS = 20;

interface ProposalsState {
  /** Waiting proposals, oldest first. */
  proposals: PresetProposal[];
}

export const presetProposalsStore = createStore<ProposalsState>()(() => ({ proposals: [] }));

const NONE: readonly PresetProposal[] = [];

/** The proposals waiting in a project, oldest first. */
export function proposalsOf(projectId: string): readonly PresetProposal[] {
  const all = presetProposalsStore.getState().proposals.filter((p) => p.projectId === projectId);
  return all.length ? all : NONE;
}

/** The proposals waiting in a project, for a component: the store's list is read whole, then filtered once per change. */
export function useProposals(projectId: string | null): readonly PresetProposal[] {
  const all = useStore(presetProposalsStore, (s) => s.proposals);
  return useMemo(() => {
    const mine = projectId ? all.filter((p) => p.projectId === projectId) : [];
    return mine.length ? mine : NONE;
  }, [all, projectId]);
}

/** One proposal by its id, while it waits. */
export const proposalById = (id: string): PresetProposal | undefined => presetProposalsStore.getState().proposals.find((p) => p.id === id);

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Whether `p` proposes for the same target as `input`, from the same agent: the newer replaces it. */
function sameTarget(p: PresetProposal, input: ProposalInput): boolean {
  if (p.projectId !== input.projectId || p.agentId !== input.agentId || p.kind !== input.kind) return false;
  return input.kind === "update" ? p.presetId === input.presetId : sameName(p.presetName, input.presetName);
}

/**
 * The preset a proposal would give, checked now as the write that applies it will be (`checkPreset`: a name blank or
 * taken, a carried server without a command, reserved or named twice), against the project's presets as they stand.
 * Throws `PresetError` (`notFound` for an update whose preset is gone). The presets must be loaded.
 */
export function proposedPreset(proposal: Pick<PresetProposal, "projectId" | "kind" | "presetId" | "change">): AgentPreset {
  const presets = agentPresetsStore.getState().list(proposal.projectId);
  if (proposal.kind === "create") {
    return checkPreset({ ...BLANK_PRESET, name: "", ...proposal.change, id: "proposed" } as AgentPreset, presets);
  }
  const current = presets.find((p) => p.id === proposal.presetId);
  if (!current) throw new PresetError("notFound", proposal.presetId);
  return checkPreset({ ...current, ...proposal.change, id: current.id }, presets);
}

/**
 * Keeps an agent's proposal, checked first (`proposedPreset`, which throws `PresetError`): it replaces the one the
 * same agent made for the same preset (or the same new name). Refused (`tooMany`) past `MAX_PROPOSALS` in a project.
 */
export function propose(input: ProposalInput): { proposal: PresetProposal; replaced: boolean } | { tooMany: true } {
  proposedPreset(input);
  const { proposals } = presetProposalsStore.getState();
  const replaced = proposals.find((p) => sameTarget(p, input));
  if (!replaced && proposals.filter((p) => p.projectId === input.projectId).length >= MAX_PROPOSALS) return { tooMany: true };
  const proposal: PresetProposal = { ...input, id: crypto.randomUUID(), at: Date.now() };
  presetProposalsStore.setState({ proposals: [...proposals.filter((p) => p !== replaced), proposal] });
  return { proposal, replaced: replaced !== undefined };
}

/** Takes a proposal off the waiting list; the one taken, or undefined when it was not waiting (answered already). */
export function withdraw(id: string): PresetProposal | undefined {
  const found = proposalById(id);
  if (found) presetProposalsStore.setState((s) => ({ proposals: s.proposals.filter((p) => p.id !== id) }));
  return found;
}

/**
 * Applies a proposal, as the user's own act: the preset made or changed in the store, from the preset as it stands
 * now (what the card shows, re-diffed live), the proposal then off the list. Resolves with the preset saved and the
 * preset as it was before (update; undefined for a create). Throws `PresetError` (a name taken since, the preset
 * gone): the proposal stays, for the user to decline.
 */
export async function applyProposal(id: string): Promise<{ proposal: PresetProposal; saved: AgentPreset; before?: AgentPreset }> {
  const proposal = proposalById(id);
  if (!proposal) throw new PresetError("notFound", id);
  const store = agentPresetsStore.getState();
  await store.load(proposal.projectId);
  if (proposal.kind === "create") {
    const { name, ...rest } = proposal.change;
    const saved = await store.create(proposal.projectId, { ...rest, name: name ?? proposal.presetName });
    withdraw(id);
    return { proposal, saved };
  }
  const before = store.get(proposal.projectId, proposal.presetId ?? "");
  if (!before) throw new PresetError("notFound", proposal.presetId);
  const saved = await store.update(proposal.projectId, before.id, proposal.change);
  withdraw(id);
  return { proposal, saved, before };
}

/** Forgets every proposal (tests). */
export function resetProposals() {
  presetProposalsStore.setState({ proposals: [] });
}
