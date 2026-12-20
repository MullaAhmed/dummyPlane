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

export function approvalState(): ApprovalState {
  throw new Error("approvalState is not written yet");
}

/** The dialog that shows the request; when the last one goes, an open request counts as refused. */
export function watchApproval(_listener: () => void): () => void {
  throw new Error("watchApproval is not written yet");
}

export function answerApproval(_requestId: number, _approved: boolean): void {
  throw new Error("answerApproval is not written yet");
}

export function ensureSetupApproved(_input: {
  project: string;
  /** The project's setup commands as they are written now. */
  read: () => Promise<readonly SetupCommand[]>;
  approve: (commands: readonly string[]) => Promise<void>;
}): Promise<ApprovalOutcome> {
  throw new Error("ensureSetupApproved is not written yet");
}
