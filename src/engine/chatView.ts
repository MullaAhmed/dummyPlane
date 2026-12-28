import type { EngineConnection } from "./connection";
import type { FeedInput } from "./feed";
import { chatPhase, isSettled, type ChatState, type Raw } from "./reducer";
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

/**
 * The plans the agent proposed, by turn item. The engine keeps each on an item of its own and refuses the call that wrote
 * it (Claude's `ExitPlanMode`), which would read as a step that failed: null for that one. A call whose plan the engine
 * did not take up is the plan itself: it is nowhere else.
 */
function proposalsOf(held: ChatState["records"]): Facts["proposals"] {
  const found: Record<string, string | null> = {};
  const taken = new Set<string>();
  const items = Object.entries(held.items);
  for (const [id, item] of items) {
    if (item.type !== "proposed_plan") continue;
    const markdown = text(held.plans[text(item.planId) ?? ""]?.markdown) ?? text(item.markdown);
    found[id] = markdown;
    if (markdown) taken.add(`${String(item.runId)} ${markdown.trim()}`);
  }
  for (const [id, item] of items) {
    if (item.toolName !== "ExitPlanMode") continue;
    const markdown = text((item.input as Raw | null | undefined)?.plan);
    if (markdown) found[id] = taken.has(`${String(item.runId)} ${markdown.trim()}`) ? null : markdown;
  }
  return found;
}

/** The turn item of a message bears the message's id, written as an address writes it. */
const OF_MESSAGE = "turn-item:message:";

/**
 * The messages that are a sub-agent's answer: the engine sends one to the agent when its CLI's own sub-agent ends, and
 * notes beside it, on an item of the same id, which one it was (t3 0.1.17).
 */
function resultsOf(held: ChatState["records"], agents: Facts["agents"]): Facts["results"] {
  const found: Record<string, Facts["results"][string]> = {};
  let names: Map<string | null, string> | undefined;
  for (const [id, item] of Object.entries(held.items)) {
    const source = item.source as Raw | null | undefined;
    if (item.type !== "notification" || source?.work !== "subagent" || !id.startsWith(OF_MESSAGE)) continue;
    names ??= new Map(Object.values(agents).map((agent) => [agent.childThreadId, agent.title]));
    let messageId = id.slice(OF_MESSAGE.length);
    try {
      messageId = decodeURIComponent(messageId);
    } catch {
      // An id written another way is the message's as it is.
    }
    found[messageId] = { name: names.get(text(source.childThreadId)) ?? "", ok: item.outcome !== "failed" };
  }
  return found;
}

function read(held: ChatState["records"]): Facts {
  const agents: Record<string, Facts["agents"][string]> = {};
  const plans: Record<string, Facts["plans"][string]> = {};
  const times: Record<string, Facts["times"][string]> = {};
  const changes: Record<string, Facts["changes"][string]> = {};
  for (const [id, item] of Object.entries(held.items)) {
    // A message is listed under its own id, not its turn item's.
    times[text(item.messageId) ?? id] = { startedAt: text(item.startedAt), completedAt: text(item.completedAt) };
    if (item.type === "subagent") agents[id] = { title: text(item.title) ?? text(item.prompt)?.trim().split("\n")[0] ?? "", childThreadId: text(item.childThreadId), prompt: text(item.prompt)?.trim() ?? "", result: text(item.result)?.trim() ?? "" };
    else if (item.type === "todo_list") plans[id] = planSteps(held.plans[text(item.planId) ?? ""]?.steps ?? item.steps);
    else if (item.type === "file_change") {
      const paths = records(item.changes).flatMap((change) => text(change.path) ?? []);
      if (paths.length > 0) changes[id] = paths;
    }
  }
  return { agents, results: resultsOf(held, agents), plans, proposals: proposalsOf(held), times, changes };
}

/** Read once for each change of the steps: a reply that streams changes none of them. */
const facts = new WeakMap<ChatState["records"], Facts>();

/**
 * The plan that waits for an answer: the last thing said, a word of the agent's after it aside, in a chat at rest. By its
 * row's id in the conversation.
 */
export function standingPlan(state: ChatState): string | undefined {
  const phase = chatPhase(state);
  if (phase === "running" || phase === "stopping" || phase === "queued") return undefined;
  const { proposals = {} } = feedInput(state);
  const last = state.entries.findLast((entry) => (entry.kind === "message" ? entry.role === "user" : Boolean(proposals[entry.id])));
  return last?.kind === "message" ? undefined : last?.id;
}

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
const asked = new WeakMap<ChatState["records"], Map<string, PendingRequests>>();

/** By thread id: the lists ask with none and the chat with its own, and neither makes the other read again. */
function askedOf(threadId: string, state: ChatState): PendingRequests {
  let known = asked.get(state.records);
  if (!known) asked.set(state.records, (known = new Map()));
  let found = known.get(threadId);
  if (!found) known.set(threadId, (found = pendingRequests(threadRequests(threadId, state))));
  return found;
}

/**
 * The approvals and questions the chat waits on the person for. One whose run settled (stopped while it asked) waits on
 * nothing, whatever the engine left its status at.
 */
export function waitingOn(threadId: string, state: ChatState): PendingRequests {
  const standing = ({ requestId }: { requestId: string }) => {
    const run = state.runs[state.requestRuns[requestId] ?? ""];
    return !run || !isSettled(run.status);
  };
  const { approvals, questions } = askedOf(threadId, state);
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

/** Read once for each change of the steps, as the facts are. */
const secrets = new WeakMap<ChatState["records"]["items"], readonly SecretRequest[]>();

/** The secrets the agent asked for in this chat, answered ones included, in its order: what `./secretRequest.ts` reads. */
export function secretsAsked(state: ChatState): readonly SecretRequest[] {
  const { items } = state.records;
  let known = secrets.get(items);
  if (!known) secrets.set(items, (known = readSecrets(items)));
  return known;
}

function readSecrets(items: ChatState["records"]["items"]): SecretRequest[] {
  return Object.entries(items).flatMap(([id, item]) => {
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

/** By the item itself, which a change replaces: a long output is looked through once, not at each drawing of its row. */
const ends = new WeakMap<Raw, boolean>();

/** A step that ended badly: by the engine's word, or by what its result says. */
export function stepFailed(state: ChatState, id: string): boolean {
  const item = state.records.items[id];
  if (!item) return false;
  let bad = ends.get(item);
  if (bad === undefined) ends.set(item, (bad = endedBadly(item)));
  return bad;
}

function endedBadly(item: Raw): boolean {
  if (item.status === "running") return false;
  if (item.status === "failed" || item.outputIndicatesFailure === true) return true;
  return failed(item.type === "command_execution" ? { exitCode: item.exitCode, output: item.output } : item.output);
}
