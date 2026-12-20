import type { FeedInput } from "./feed";
import type { ChatState, Raw } from "./reducer";
import type { ThreadRequests } from "./requests";
import type { RewindCheckpoint, RewindRun, RewindTurnItem } from "./rewind";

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
export function rewindInput(state: ChatState): { runs: RewindRun[]; checkpoints: RewindCheckpoint[]; turnItems: RewindTurnItem[] } {
  return {
    runs: Object.values(state.runs),
    checkpoints: Object.values(state.records.checkpoints) as unknown as RewindCheckpoint[],
    turnItems: Object.values(state.records.items) as unknown as RewindTurnItem[],
  };
}
