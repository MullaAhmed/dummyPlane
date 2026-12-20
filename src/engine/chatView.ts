import type { EngineConnection } from "./connection";
import type { FeedInput } from "./feed";
import { isSettled, type ChatState, type Raw } from "./reducer";
import { pendingRequests, type PendingRequests, type ThreadRequests } from "./requests";
import { rewindTargets, type RewindCheckpoint, type RewindRun, type RewindTarget, type RewindTurnItem } from "./rewind";
import type { SecretField, SecretRequest } from "./secretRequest";
import { detailOf, failed, type StepDetail } from "./toolResult";

/**
 * What the chat's own rules read, taken from its state: the list (`./feed.ts`), what waits on the person
 * (`./requests.ts`), what can be gone back to (`./rewind.ts`).
 */

type Facts = Required<Omit<FeedInput, "state">>;

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);
const records = (value: unknown): Raw[] => (Array.isArray(value) ? value.filter((one): one is Raw => typeof one === "object" && one !== null) : []);
const STEP_STATES = new Set(["pending", "running", "completed"]);

function planSteps(value: unknown): Facts["plans"][string] {
  return records(value).flatMap((step) => {
    const words = text(step.text);
    const status = STEP_STATES.has(step.status as string) ? (step.status as "pending" | "running" | "completed") : "pending";
    return words ? [{ text: words, status }] : [];
  });
}

function read(held: ChatState["records"]): Facts {
  const agents: Record<string, Facts["agents"][string]> = {};
  const plans: Record<string, Facts["plans"][string]> = {};
  const times: Record<string, Facts["times"][string]> = {};
  const changes: Record<string, Facts["changes"][string]> = {};
  for (const [id, item] of Object.entries(held.items)) {
    // A message is listed under its own id, not its turn item's.
    times[text(item.messageId) ?? id] = { startedAt: text(item.startedAt), completedAt: text(item.completedAt) };
    if (item.type === "subagent") agents[id] = { title: text(item.title) ?? text(item.prompt)?.trim().split("\n")[0] ?? "", childThreadId: text(item.childThreadId) };
    else if (item.type === "todo_list") plans[id] = planSteps(held.plans[text(item.planId) ?? ""]?.steps ?? item.steps);
    else if (item.type === "file_change") {
      const paths = records(item.changes).flatMap((change) => text(change.path) ?? []);
      if (paths.length > 0) changes[id] = paths;
    }
  }
  return { agents, plans, times, changes };
}

/** Read once for each change of the steps: a reply that streams changes none of them. */
const facts = new WeakMap<ChatState["records"], Facts>();

export function feedInput(state: ChatState): FeedInput {
  let known = facts.get(state.records);
  if (!known) facts.set(state.records, (known = read(state.records)));
  return { state, ...known };
}

export function threadRequests(threadId: string, state: ChatState): ThreadRequests {
  return { threadId, runtimeRequests: Object.values(state.records.requests), turnItems: Object.values(state.records.items) };
}

/** The engine's own records, whose shapes `./rewind.ts` reads defensively. */
export function rewindInput(state: ChatState): { runs: RewindRun[]; checkpoints: RewindCheckpoint[]; turnItems: RewindTurnItem[]; worktreePath: string | null } {
  return {
    runs: Object.values(state.runs),
    checkpoints: Object.values(state.records.checkpoints) as unknown as RewindCheckpoint[],
    turnItems: Object.values(state.records.items) as unknown as RewindTurnItem[],
    worktreePath: text(state.records.thread?.worktreePath) ?? null,
  };
}

/** Read once for each change of the engine's records, as the facts are: a reply that streams asks nothing new. */
const asked = new WeakMap<ChatState["records"], PendingRequests & { threadId: string }>();

/**
 * The approvals and questions the chat waits on the person for. One whose run settled (stopped while it asked) waits on
 * nothing, whatever the engine left its status at.
 */
export function waitingOn(threadId: string, state: ChatState): PendingRequests {
  let known = asked.get(state.records);
  if (known?.threadId !== threadId) asked.set(state.records, (known = { threadId, ...pendingRequests(threadRequests(threadId, state)) }));
  const standing = ({ requestId }: { requestId: string }) => {
    const run = state.runs[state.requestRuns[requestId] ?? ""];
    return !run || !isSettled(run.status);
  };
  const { approvals, questions } = known;
  // A question answered by a message outlives its run: the agent reads it when it goes on.
  return { approvals: approvals.filter(standing), questions: questions.filter((question) => question.viaMessage || standing(question)) };
}

const word = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

const SECRET_STATES = new Set(["pending", "saved", "declined", "cancelled"]);

function fieldsOf(value: unknown): SecretField[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.flatMap((raw: Raw | null) => {
    const name = word(raw?.name);
    if (!raw || !name) return [];
    const placeholder = word(raw.placeholder);
    return [{ name, label: word(raw.label) ?? name, ...(placeholder ? { placeholder } : {}), ...(raw.secret === false ? { secret: false } : {}) }];
  });
}

/** The secrets the agent asked for in this chat, answered ones included, in its order: what `./secretRequest.ts` reads. */
export function secretsAsked(state: ChatState): SecretRequest[] {
  return Object.entries(state.records.items).flatMap(([id, item]) => {
    if (item.type !== "secret_request") return [];
    const fields = fieldsOf(item.fields);
    const placeholder = word(item.placeholder);
    // A state not known here is not one to type a secret into.
    const status = SECRET_STATES.has(item.secretStatus as string) ? (item.secretStatus as SecretRequest["status"]) : "cancelled";
    return [{ id, label: word(item.label) ?? "", reason: word(item.reason) ?? "", ...(placeholder ? { placeholder } : {}), ...(item.delivery === "file" ? { delivery: "file" as const } : {}), ...(fields ? { fields } : {}), status }];
  });
}

/** The person's messages that can be gone back to, by message id, and where each goes. */
export const rewindable = (state: ChatState): Record<string, RewindTarget> => rewindTargets(rewindInput(state));

/** A turn item as `./toolResult.ts` reads it: a search keeps its words and its results under names of its own. */
const asStep = (item: Raw) => (item.type === "file_search" || item.type === "web_search" ? { type: item.type, input: item.pattern, output: item.results } : { type: text(item.type) ?? "", input: item.input, output: item.output });

/**
 * What there is to see in a step when it is opened; null for nothing. An output the engine held back, for its length, is
 * asked for now; out of reach, the part the chat holds is shown.
 */
export async function openStep(threadId: string, state: ChatState, id: string, connection: Pick<EngineConnection, "call"> | null): Promise<StepDetail | null> {
  const item = state.records.items[id];
  if (!item) return null;
  if (item.outputOmitted !== true || !connection) return detailOf(asStep(item));
  const answer = await connection.call("orchestration.getTurnItem", { threadId, itemId: id }).catch(() => null);
  const [whole] = records([(answer as { item?: unknown } | null)?.item]);
  return detailOf(asStep(whole ?? item));
}

/** A step that ended badly: by the engine's word, or by what its result says. */
export function stepFailed(state: ChatState, id: string): boolean {
  const item = state.records.items[id];
  if (!item || item.status === "running") return false;
  if (item.status === "failed" || item.outputIndicatesFailure === true) return true;
  return failed(item.type === "command_execution" ? { exitCode: item.exitCode, output: item.output } : item.output);
}
