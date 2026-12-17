import { toast } from "sonner";
import { agentChanged, type UndoOutcome } from "@/agents/agentChanges";
import { changeDid, type ChangeLine } from "@/agents/changeLine";
import { messages } from "@/i18n";
import { logError, toastError } from "@/lib/errorToast";
import { notify } from "@/mission/events";
import { showWaitToast, sweepQuestionToasts } from "@/mission/missionToasts";
import { presetMessages } from "@/mcp/presetMessages";
import { recordNotification } from "@/notifications/capture";
import { nodesStore, sessionOf } from "@/store/nodes";
import { isRunning } from "@/store/terminalStatus";
import { agentPresetsMessages } from "./messages";
import { applyProposal, presetProposalsStore, proposalById, withdraw, type PresetProposal } from "./proposals";
import { showProposal } from "./presetsIntentStore";
import { presetErrorText } from "./save";
import { agentPresetsStore, PresetError } from "./store";
import type { AgentPreset } from "./types";

/**
 * What the user is told of an agent's preset proposal (`./proposals.ts`), and what the agent hears of their answer.
 * A proposal is told once: a toast with Review, which opens Settings › Agent presets on it, and an unread entry in the
 * notification panel, as a question an agent asks. The answer is the user's alone, from the proposal's card in the
 * section: Apply saves it (the user's own act, told back with an Undo), Decline drops it. Either way the agent hears it
 * typed into its terminal, when it still runs.
 */

/** The toast's id: a busy agent's next proposal replaces its toast. */
const toastId = (agentId: string) => `preset-proposal:${agentId}`;

/** An agent just proposed (`replaced`: it replaced its own earlier proposal for the same preset). */
export function toldProposed(proposal: PresetProposal, _replaced: boolean): void {
  try {
    const t = messages(agentPresetsMessages).proposals;
    const text = proposal.kind === "create" ? t.toldCreate(proposal.agentName, proposal.presetName) : t.toldUpdate(proposal.agentName, proposal.presetName);
    const workspaceId = nodesStore.getState().nodes[proposal.agentId]?.workspaceId;
    recordNotification({ type: "question", kind: "info", title: text, description: t.toldNext, context: workspaceId ? { nodeId: proposal.agentId, workspaceId } : null, standalone: true });
    // It asks the user: it stays until the proposal is answered, from its card or by a newer one.
    const id = toastId(proposal.agentId);
    const stands = () => proposalById(proposal.id) !== undefined;
    showWaitToast(id, text, stands, { description: t.toldNext, action: { label: t.review, onClick: () => showProposal(proposal.projectId, proposal.id) } });
    const stop = presetProposalsStore.subscribe(() => {
      if (stands()) return;
      stop();
      sweepQuestionToasts();
    });
  } catch (error) {
    console.warn("preset proposal not told", error);
  }
}

/** Types the user's answer into the proposing agent's terminal, while it runs: a closed or stopped one hears nothing. */
function tellAgent(proposal: PresetProposal, line: string) {
  const record = nodesStore.getState().nodes[proposal.agentId];
  if (!sessionOf(record) || !isRunning(proposal.agentId)) return;
  notify(proposal.agentId, line);
}

/** The fields of a preset, its id aside: what an Undo puts back. */
const fieldsOf = ({ id: _id, ...fields }: AgentPreset) => fields;
const same = (a: AgentPreset | undefined, b: AgentPreset) => a !== undefined && JSON.stringify(a) === JSON.stringify(b);

/**
 * The Undo of an applied proposal: the preset back as it was (an update), or taken away (a create), only while it stands
 * as the proposal left it. A later change of the user's is never undone.
 */
function undoOf(projectId: string, saved: AgentPreset, before: AgentPreset | undefined): () => Promise<UndoOutcome> {
  return async () => {
    const t = messages(agentPresetsMessages).proposals;
    const store = agentPresetsStore.getState();
    const now = store.get(projectId, saved.id);
    if (!now) return { done: false, why: t.undoGone };
    if (!same(now, saved)) return { done: false, why: t.undoChangedSince };
    // A new preset the user has since made a default is theirs now: taking it away would clear the mark too.
    const marks = store.byProject[projectId];
    if (!before && (marks?.defaultId === saved.id || marks?.subagentDefaultId === saved.id)) return { done: false, why: t.undoMarked };
    if (before) await store.update(projectId, saved.id, fieldsOf(before));
    else await store.delete(projectId, saved.id);
    return { done: true };
  };
}

/**
 * The user's answer from the proposal's card. Apply saves it, from the preset as it stands now: a refusal of the store
 * (a name taken since, the preset gone) is a toast, and the proposal waits on. Resolves once the store saved.
 */
export async function decideProposal(id: string, answer: "apply" | "decline"): Promise<void> {
  const told = messages(presetMessages).told;
  if (answer === "decline") {
    const proposal = withdraw(id);
    if (proposal) tellAgent(proposal, proposal.kind === "create" ? told.declinedCreate(proposal.presetName) : told.declinedUpdate(proposal.presetName));
    return;
  }
  const t = messages(agentPresetsMessages).proposals;
  let applied: Awaited<ReturnType<typeof applyProposal>>;
  try {
    applied = await applyProposal(id);
  } catch (error) {
    // A refusal of the store is said in words; its code goes to the log.
    if (error instanceof PresetError) {
      logError(t.applyFailed, error);
      toastError(t.applyFailed, { next: presetErrorText(error) });
    } else toastError(t.applyFailed, { error });
    return;
  }
  const { proposal, saved, before } = applied;
  tellAgent(proposal, proposal.kind === "create" ? told.appliedCreate(saved.name) : told.appliedUpdate(saved.name));
  const text: ChangeLine = { who: proposal.agentName, what: saved.name, did: proposal.kind === "create" ? t.appliedCreate : t.applied };
  const workspaceId = nodesStore.getState().nodes[proposal.agentId]?.workspaceId;
  // Told as a change of the agent's (its toast, the panel's entry, the Undo): by then its terminal may be closed, and the
  // change is told plainly, with no place to show.
  if (workspaceId) agentChanged({ agentId: proposal.agentId, workspaceId, text, undo: undoOf(proposal.projectId, saved, before) });
  else toast.success(text.what, { id: toastId(proposal.agentId), description: changeDid(text) });
}
