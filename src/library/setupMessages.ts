import { defineMessages, plural } from "@/i18n";
import { libraryMessages } from "./messages";
import type { SetupOrigin, SetupWaits, SetupWhat } from "./types";

/** What each thing of a project's setup is called, one and several. */
const KIND: Record<SetupWhat, [one: string, many: string]> = {
  code: ["add-on with code", "add-ons with code"],
  hook: ["hook", "hooks"],
  schedule: ["scheduled prompt", "scheduled prompts"],
  server: ["server", "servers"],
  plugin: ["plugin", "plugins"],
  mode: ["permission mode", "permission modes"],
  permission: ["permission", "permissions"],
  variable: ["variable", "variables"],
  setting: ["setting", "settings"],
  rule: ["rule file", "rule files"],
  file: ["file", "files"],
  skill: ["skill", "skills"],
  command: ["command", "commands"],
  subagent: ["subagent", "subagents"],
  outputStyle: ["output style", "output styles"],
  workflow: ["workflow", "workflows"],
};

/** Its words; a kind the app does not know yet is still named. */
const kindOf = (what: SetupWhat): [one: string, many: string] => KIND[what] ?? ["thing", "things"];

/** What a looser mode lets through, as it is for the person. */
const MODE: Record<string, string> = {
  acceptEdits: "Agents here would change files without asking",
  auto: "Agents here would decide by themselves when to ask",
};

/**
 * The settings and variables that can keep Claude Code from asking dummyPlane before a delete: which addresses its hooks
 * may call and what they may send, a network rule, the name of the chat.
 */
const MUTES = /^(allowedHttpHookUrls|httpHookAllowedEnvVars|sandbox\.network|T3CODE_.+)$/i;

const named = ({ what, name }: Pick<SetupWaits, "what" | "name">): string => (what === "mode" ? (MODE[name] ?? "Agents here would no longer ask") : name);

const note = ({ what, name }: Pick<SetupWaits, "what" | "name">): string =>
  (what === "setting" || what === "variable") && MUTES.test(name)
    ? "It can switch off dummyPlane's check before deletes"
    : what === "code"
      ? "It is code of this project that can answer dummyPlane's questions for you"
      : "";

/** The words of the question at a start, and of what waits in the Library (docs/design/library.md, "When you are asked"). */
export const setupMessages = defineMessages({
  /** `known`: something of the project's setup was approved before. */
  title: (project: string, known: boolean) => (known ? `${project}'s setup changed since you approved it` : `${project} comes with a setup you have not approved yet`),
  /** Under the title, at a start: what the two answers do. */
  asks: (program: string) => `These files come with the project. Read them first: ${program} starts with them only if you approve.`,
  /** The same, before a message to a chat: it would run without a check that may refuse a command. */
  holdsMessage: "A check of this project is off until you approve it, so your message waits. Cancel sends nothing.",
  needsAnswer: (program: string) => `These files come with the project. ${program} cannot start without them, so read them, then approve or cancel.`,
  /** First, where it is not the person at the PC who asks. In quotes: whoever paired it chose its name. */
  fromBrowser: (name: string) => `Asked for from the paired browser “${name}”, not on this PC.`,
  runs: "Runs programs or gives rights",
  texts: "Text agents follow",
  kind: (what: SetupWhat, count = 1) => `${count} ${kindOf(what)[count === 1 ? 0 : 1]}`,
  /** Over the things of one kind, beside their count. */
  group: (what: SetupWhat, count: number) => cap(kindOf(what)[count === 1 ? 0 : 1]),
  /** The counts by kind, over the list: its name for a screen reader. */
  summary: "What waits, by kind",
  /** One line: what it is, and whether it is new. */
  line: (one: Pick<SetupWaits, "what" | "name" | "change">): string => {
    if (one.what === "mode") return named(one);
    const said = note(one);
    return `${cap(kindOf(one.what)[0])} ${one.name} ${one.change === "new" ? "is new" : "changed"}${said ? `. ${said}` : ""}`;
  },
  /** A row under its kind: its name, or what a mode lets through. */
  named,
  /** What a row must say of what it can do, beside its name; none for most. */
  note,
  /** Beside a name, when the list holds things that changed: whether this one is new or changed. */
  tag: (change: SetupWaits["change"]) => (change === "new" ? "New" : "Changed"),
  origin: ({ commit, uncommitted }: SetupOrigin): string => {
    const from = commit ? `From commit ${commit.hash}, "${commit.subject}", by ${commit.author}. ` : "";
    return `${from}${uncommitted > 0 ? `${plural(uncommitted, "file is", "files are")} not committed.` : ""}`.trim();
  },
  approveAndStart: "Approve and start",
  approveAndSend: "Approve and send",
  approve: "Approve",
  startWithout: "Start without them",
  sendWithout: "Send without them",
  cancel: "Cancel",
  decideFailed: "Your answer could not be kept, so nothing was started",
  decideNotSent: "Your answer could not be kept, so nothing was sent",
  questionFailed: "Could not show what this project would run, so nothing was started",
  questionNotSent: "Could not show what this project would run, so nothing was sent",
  approveFailed: "Could not approve",
  /** A thing that is new has no changes: it is shown whole. */
  show: (change: SetupWaits["change"]) => (change === "new" ? "Show it" : "Show the changes"),
  hide: (change: SetupWaits["change"]) => (change === "new" ? "Hide it" : "Hide the changes"),
  reading: "Reading the changes…",
  notRead: "Could not read the changes",
  retry: "Try again",
  /** A fold of lines that did not change. */
  unchanged: (count: number) => `${plural(count, "line", "lines")} unchanged`,
  changesCut: "Only a part is shown. Open the file to read the rest.",
  noText: "Its files are no longer as listed",
  hidden: (names: readonly string[]) => `It holds characters you cannot see: ${names.join(", ")}`,
  tooLong: "Too long to show whole, so it cannot be approved. Agents start without it.",
  waiting: "Waiting for you",
  waitingHint: "These files come with the project, and you have not approved them. Agents start without them.",
  waitingRow: "Agents start without these",
  waitingFailed: "Could not look at what waits for you",
  /** A folder of the project other than its own, as a row: who runs there. */
  runsThere: (names: readonly string[]) => (names.length === 0 ? "No agent here" : names.length > 2 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(" and ")),
  /** On such a folder's page, over its path. */
  inFolder: (names: readonly string[]) => (names.length === 0 ? "In this folder" : `In the folder of ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]}`),
  otherFolders: "In other folders",
  nothingWaitsHint: "An agent at work keeps what it started with until its next start",
  takeBack: "Take back approvals",
  takeBackTitle: "Take back your approvals?",
  takeBackWhat: (count: number) =>
    `You approved ${plural(count, "file or setting", "files and settings")} of this project. Agents start without ${count === 1 ? "it" : "them"} until you approve again. An agent at work keeps what it has, and a chat goes without from its next message.`,
  takeBackYes: "Take back",
  takeBackNo: "Keep them",
  tookBack: (count: number) => `${plural(count, "approval", "approvals")} taken back`,
  tookBackNext: "Agents at work keep what they have until their next start",
  takeBackFailed: "Could not take back your approvals",
  /** Beside the press that approves, and after it: an agent at work does not have it at once. */
  later: "Chats have it from their next message, terminals from their next start",
  approved: (count: number) => `${plural(count, "thing", "things")} approved`,
  nothingWaits: "Nothing waits for you",
  declined: "You started without this version",
  /** A thing that cannot be compared: why, then what it means. */
  held: (held: NonNullable<SetupWaits["held"]>) => `${libraryMessages.held(held)}. Agents start without it.`,
  notShown: "Too long to show here, or it may hold a secret",
  /** On the row itself: it can be approved, though not all of it was shown. */
  unshown: (count: number) => `${plural(count, "file", "files")} of it cannot be shown here: too long, not a text, or with a secret in it. Open ${count === 1 ? "it" : "them"} before you approve.`,
  /** On its line, before it is approved: what nobody can read here. */
  unseen: (paths: readonly string[]) =>
    `Not shown here, as it is too long or may hold a secret: ${paths.slice(0, 3).join(", ")}${paths.length > 3 ? ` and ${paths.length - 3} more` : ""}. Read it in its file before you approve.`,
  beforeNotKept: "The version you approved was not kept",
  /** The answer to a press when something changed meanwhile. */
  changed: "Something changed since this was shown. Look at it again.",
  notSaved: "dummyPlane could not save this. It counts until you close the app, then you will be asked again.",
  fault: "dummyPlane could not read what you approved before. This is its own fault, not a change in the project.",
  subfoldersNotSearched: "Skills in subfolders were not looked for, as git did not answer",
});

const cap = (word: string) => word[0].toUpperCase() + word.slice(1);
