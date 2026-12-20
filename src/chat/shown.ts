import type { FeedRow } from "@/engine/feed";
import type { ChatLink } from "@/engine/chatStore";
import type { ChatPhase, QueuedMessage } from "@/engine/reducer";
import type { StepDetail } from "@/engine/toolResult";

/**
 * What the chat's parts draw and what they ask for, apart from where it comes from: the canvas's card and the chat view
 * draw the same parts from the same shape, and a story or a test fills it by hand.
 */

/**
 * The engine on its way to this PC, downloaded once: how much of it is here (`share`, 0 to 1, null while its size is not
 * known), then its check, or why it did not come. The names are the link's own to be (`ChatLink`).
 */
export type EngineSetup = { state: "getting"; step: "download" | "check"; share: number | null } | { state: "getFailed"; reason: string };

/** An approval with its words made safe to read (`@/engine/approvalText`). `text` is missing until the engine sent them. */
export interface ShownApproval {
  id: string;
  kind: string;
  text?: string;
  cut: boolean;
  hidden: readonly string[];
}

/** How a request ended, as its line in the conversation says it. */
export type RequestOutcome = "waiting" | "allowed" | "denied" | "unanswered";

export interface ChatShown {
  name: string;
  link: ChatLink | EngineSetup;
  rows: readonly FeedRow[];
  phase: ChatPhase;
  /** Oldest first: the first one is asked, the others are counted. */
  approvals: readonly ShownApproval[];
  outcomeOf: (requestId: string) => RequestOutcome;
  stepFailed: (stepId: string) => boolean;
  queued: readonly QueuedMessage[];
  errors: readonly string[];
  draft: string;
  /** The model of its next turns. */
  model: string;
}

/** Each is false, or null, when it did not reach the engine: its reason is in `ChatShown.errors`. */
export interface ChatActions {
  setDraft: (text: string) => void;
  /** Sends the draft: behind the work under way, or handed to it (`steer`). */
  send: (how?: { steer?: boolean }) => void;
  stop: () => void;
  setModel: (model: string) => void;
  answer: (approvalId: string, decision: "accept" | "decline") => Promise<boolean>;
  openStep: (stepId: string) => Promise<StepDetail | null>;
  /** A message that did not reach the engine (`ChatMessage.unsent`): tried again, or dropped. */
  sendAgain: (messageId: string) => void;
  discard: (messageId: string) => void;
  retry: () => void;
  queue: {
    edit: (runId: string, text: string) => Promise<boolean>;
    remove: (runId: string) => Promise<boolean>;
    move: (runId: string, before: string | null) => Promise<boolean>;
    steer: (runId: string) => Promise<boolean>;
    resume: () => Promise<boolean>;
  };
  /** Escape: the canvas lets the node go. */
  leave?: () => void;
}
