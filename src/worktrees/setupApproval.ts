/**
 * Before a project's setup commands run, the person sees the ones nobody approved as they are written and says yes or no.
 * The app keeps the approvals and checks them again when it runs a command: this only asks.
 */

export interface SetupCommand {
  command: string;
  approved: boolean;
}

export interface ApprovalRequest {
  /** Names this request, so an answer reaches only the request whose commands were on screen. */
  id: number;
  project: string;
  /** Exactly the texts that an approval records. */
  commands: readonly string[];
}

export interface ApprovalState {
  /** Stays after the answer, so a closing dialog keeps its text. */
  request: ApprovalRequest | null;
  open: boolean;
}

export type ApprovalOutcome = { status: "proceed" } | { status: "cancelled" } | { status: "blocked"; message: string };

let state: ApprovalState = { request: null, open: false };
let resolvePending: ((approved: boolean) => void) | null = null;
let lastId = 0;
const listeners = new Set<() => void>();

function publish(next: ApprovalState): void {
  state = next;
  for (const listener of listeners) listener();
}

export const approvalState = (): ApprovalState => state;

/** The dialog that shows the request; when the last one goes, an open request counts as refused. */
export function watchApproval(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    if (listeners.delete(listener) && listeners.size === 0 && state.request) answerApproval(state.request.id, false);
  };
}

/** An answer to a request since replaced is dropped. */
export function answerApproval(requestId: number, approved: boolean): void {
  if (state.request?.id !== requestId) return;
  const resolve = resolvePending;
  resolvePending = null;
  if (state.open) publish({ ...state, open: false });
  resolve?.(approved);
}

function ask(project: string, commands: readonly string[]): Promise<boolean> {
  // With nothing to show them, nobody saw the commands.
  if (listeners.size === 0) return Promise.resolve(false);
  resolvePending?.(false);
  lastId += 1;
  const request = { id: lastId, project, commands };
  return new Promise((resolve) => {
    resolvePending = resolve;
    publish({ request, open: true });
  });
}

const blocked = (error: unknown): ApprovalOutcome => ({ status: "blocked", message: error instanceof Error ? error.message : String(error) });

export async function ensureSetupApproved(input: {
  project: string;
  /** The project's setup commands as they are written now. */
  read: () => Promise<readonly SetupCommand[]>;
  approve: (commands: readonly string[]) => Promise<void>;
}): Promise<ApprovalOutcome> {
  try {
    const commands = (await input.read()).filter((c) => !c.approved).map((c) => c.command);
    if (commands.length === 0) return { status: "proceed" };
    if (!(await ask(input.project, commands))) return { status: "cancelled" };
    await input.approve(commands);
    return { status: "proceed" };
  } catch (error) {
    return blocked(error);
  }
}
