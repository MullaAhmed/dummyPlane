import type { SwitchName, Switches } from "@/agents/engineModels";
import type { Read } from "@/engine/code/calls";
import type { RestoreList } from "@/engine/code/restore";
import type { Attachment } from "@/engine/attachments";
import type { FeedRow } from "@/engine/feed";
import type { ChatLink } from "@/engine/chatStore";
import type { ChatCommand } from "@/engine/commandList";
import type { ProjectFile } from "@/engine/projectFiles";
import type { ChatPhase, QueuedMessage } from "@/engine/reducer";
import type { Question } from "@/engine/requests";
import type { SecretAnswer, SecretRequest } from "@/engine/secretRequest";
import type { SentFile } from "@/engine/sentMessages";
import type { Refusal } from "@/engine/together/choices";
import type { EffortLevel } from "@/mission/router";
import type { Without } from "@/nodes/without/WithoutLine";
import type { StepDetail } from "@/engine/toolResult";
import type { ChatMode } from "@/nodes/types";
import type { AskedInText } from "./askedInText";
import type { BlockedReport } from "./blocked";
import type { TurnLine } from "./turnLines";

/**
 * What the chat's parts draw and what they ask for, apart from where it comes from: the canvas's card and the chat view
 * draw the same parts from the same shape, and a story or a test fills it by hand.
 */

/** An approval with its words made safe to read (`@/engine/approvalText`). `text` is missing until the engine sent them. */
export interface ShownApproval {
  id: string;
  kind: string;
  text?: string;
  cut: boolean;
  hidden: readonly string[];
  /** The sub-agent that asks; absent for the chat's own agent. */
  from?: string;
  /** Why it is asked, when the engine says: dummyPlane's own words when its guard asks (`guarded`). */
  reason?: string;
  /** dummyPlane's guard asks (a delete outside the chat's folder): asked every time, whatever was allowed before. */
  guarded?: boolean;
  /** The engine sent the request without its end, which is nowhere to read: an Allow would be for words nobody saw. */
  endMissing?: boolean;
}

/** How a request ended, as its line in the conversation says it. */
export type RequestOutcome = "waiting" | "allowed" | "denied" | "unanswered";

/** The words of the reply being written, as they come: its row alone follows them, and nothing else is drawn for them. */
export interface LiveWords {
  subscribe: (listener: () => void) => () => void;
  /** A message's words now; undefined for one that is not there. */
  of: (messageId: string) => string | undefined;
}

export interface ChatShown {
  name: string;
  link: ChatLink;
  /** The folder it works in: a path inside it is shown from there. */
  folder?: string;
  rows: readonly FeedRow[];
  /** The engine holds older turns that are not in `rows` (`ChatActions.earlier`). */
  more?: boolean;
  /** Absent: the words are those of the rows. */
  words?: LiveWords;
  phase: ChatPhase;
  /** Oldest first: the first one is asked, the others are counted. */
  approvals: readonly ShownApproval[];
  questions: readonly Question[];
  /** Those still to be answered. */
  secrets: readonly SecretRequest[];
  /** Its last report says it is blocked, and it has not worked since: a message answers it. */
  blocked?: BlockedReport;
  /** Its last reply ends on a question to the person, asked in its text: a message answers it. */
  asks?: AskedInText;
  /** In the archive: its conversation is read, and nothing is written to it before it is taken out. */
  archived?: boolean;
  /** The plan it proposed stands: nothing was said since, and it rests until the person answers it. The row's id. */
  plan?: string;
  outcomeOf: (requestId: string) => RequestOutcome;
  stepFailed: (stepId: string) => boolean;
  /** The chat can go back to before this message of the person's, now. */
  canGoBack: (messageId: string) => boolean;
  queued: readonly QueuedMessage[];
  /** A message of the person's is on its way, or did not leave. */
  sending?: boolean;
  errors: readonly string[];
  draft: string;
  /** What goes with the message being written. */
  files: readonly Attachment[];
  /** What the Chat view's field holds beside them, which goes with a message sent from there alone. */
  elsewhere?: readonly string[];
  /** The model of its next turns. */
  model: string;
  /** How hard its next turns think; absent: the person's settings, else the model's own. */
  effort?: EffortLevel;
  /** Its next turns run Fast, or as Ultracode, where its model has them (`@/agents/engineModels`). */
  fast?: boolean;
  ultracode?: boolean;
  /** Whether its model thinks first, for one with that choice in the levels' place. */
  thinking?: boolean;
  /** The context window picked for it, where its model has a choice. */
  contextWindow?: string;
  /** What was picked for it and cannot be given: it takes no message until the person answers. */
  refusal?: Pick<Refusal, "missing" | "why">;
  /** What of its project it works without, as the person has not approved it. */
  without?: Without;
  /** How far it goes without asking, in force now: a stricter one picked while it works counts at once. */
  mode: ChatMode;
  /** A looser one picked while it works: it waits for the next turn, as the engine would end this one for it. */
  nextMode?: ChatMode;
  /** The one the engine has for it: what is looser than this waits while it works. */
  threadMode: ChatMode;
  /** By the row each stands under: the turns that changed files. */
  turnLines?: ReadonlyMap<string, TurnLine>;
}

/** What came of answering a refusal. `missing`: something still is. `later`: the chat works or is out of reach, nothing changed. */
export type RefusalAnswer = "done" | "missing" | "later";

/** Each is false, or null, when it did not reach the engine: its reason is in `ChatShown.errors`. */
export interface ChatActions {
  setDraft: (text: string) => void;
  /** Reads the older turns of a long chat too. */
  earlier?: () => void;
  /** Sends the draft: behind the work under way, or handed to it (`steer`). */
  send: (how?: { steer?: boolean }) => void;
  attach: (files: readonly File[]) => void;
  /** Words pasted into the field: a block of them is not the person's typing (`@/agents/typedWords`). */
  pasted: (text: string) => void;
  /** The commands and skills a message may start with; absent where none are offered. Rejects when they cannot be read. */
  commands?: () => Promise<readonly ChatCommand[]>;
  /** The files of the chat's folder that fit what is typed after an `@`. The same. */
  findFiles?: (query: string) => Promise<readonly ProjectFile[]>;
  retryFile: (id: string) => void;
  removeFile: (id: string) => void;
  stop: () => void;
  setModel: (model: string) => void;
  setEffort: (effort: EffortLevel) => void;
  setSwitch: <Name extends SwitchName>(name: Name, value: NonNullable<Switches[Name]>) => void;
  setMode: (mode: ChatMode) => void;
  /** Without what is missing, from now on; and once more with all of it. */
  goOnWithout: () => Promise<RefusalAnswer>;
  tryPicksAgain: () => Promise<RefusalAnswer>;
  /** `acceptForSession`: this kind of thing, for the rest of the chat. */
  answer: (approvalId: string, decision: "accept" | "acceptForSession" | "decline") => Promise<boolean>;
  answerQuestion: (requestId: string, answers: Record<string, unknown>) => Promise<boolean>;
  dismissQuestion: (question: Question) => Promise<boolean>;
  /** Sends `words` as the person's message, the field left alone. */
  say?: (words: string) => Promise<boolean>;
  /** The question its last reply ends on needs no answer: it is asked no more. */
  putAside?: () => void;
  /**
   * Says yes to the plan it proposed, in `mode` from now on: the person's own change of its permissions, then the
   * message. False when either did not go through: nothing is sent in a mode that was not taken.
   */
  goAhead?: (mode: ChatMode) => Promise<boolean>;
  /** Rejects when the engine did not take it. */
  sendSecret: (requestId: string, answer: SecretAnswer) => Promise<void>;
  /** Takes the chat back to before a message of the person's, whose `words`, as they are shown, return to the field. The files stay as they are unless `restoreFiles`. */
  goBack: (messageId: string, words: string, restoreFiles?: boolean) => Promise<boolean>;
  /** What putting the files back to before that message would touch, to be read; null where they cannot be put back. */
  filesBack?: (messageId: string) => (() => Promise<Read<RestoreList>>) | null;
  openStep: (stepId: string) => Promise<StepDetail | null>;
  /** Opens a file of its folder that its words name, beside the conversation: `path` from that folder. */
  openFile?: (path: string, line?: number) => void;
  /** Shows what a turn changed, beside the conversation. */
  openTurn?: (turn: number) => void;
  /** A message that did not reach the engine (`ChatMessage.unsent`): tried again, or dropped. */
  sendAgain: (messageId: string) => void;
  discard: (messageId: string) => void;
  /** Closes what the chat said went wrong. */
  clearErrors?: () => void;
  retry: () => void;
  /** Takes the chat out of the archive; false when the engine did not, which is said. */
  unarchive?: () => Promise<boolean>;
  /** Takes the card of a chat that was deleted off its canvas. */
  close: () => void;
  queue: {
    /** `files`: all it goes with from now on; absent, they stay as they are. */
    edit: (runId: string, text: string, files?: readonly SentFile[]) => Promise<boolean>;
    remove: (runId: string) => Promise<boolean>;
    move: (runId: string, before: string | null) => Promise<boolean>;
    steer: (runId: string) => Promise<boolean>;
    resume: () => Promise<boolean>;
  };
  /** Escape: the canvas lets the node go. */
  leave?: () => void;
}
