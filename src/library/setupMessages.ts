import { defineMessages, plural } from "@/i18n";
import { libraryMessages } from "./messages";
import type { SetupOrigin, SetupWaits, SetupWhat } from "./types";

/** What each thing of a project's setup is called, one and several. */
const KIND: Record<SetupWhat, [one: string, many: string]> = {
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

/** What a looser mode lets through, as it is for the person. */
const MODE: Record<string, string> = {
  acceptEdits: "Agents here would change files without asking",
  auto: "Agents here would decide by themselves when to ask",
};

/** The words of the question at a start, and of what waits in the Library (docs/design/library.md, "When you are asked"). */
export const setupMessages = defineMessages({
  /** `known`: something of the project's setup was approved before. */
  title: (project: string, known: boolean) => (known ? `${project}'s setup changed since you approved it` : `${project} comes with a setup you have not approved yet`),
  runs: "Runs programs or gives rights",
  texts: "Text agents follow",
  kind: (what: SetupWhat, count = 1) => `${count} ${KIND[what][count === 1 ? 0 : 1]}`,
  /** One line: what it is, and whether it is new. */
  line: ({ what, name, change }: Pick<SetupWaits, "what" | "name" | "change">): string =>
    what === "mode" ? (MODE[name] ?? "Agents here would no longer ask") : `${cap(KIND[what][0])} ${name} ${change === "new" ? "is new" : "changed"}`,
  origin: ({ commit, uncommitted }: SetupOrigin): string => {
    const from = commit ? `From commit ${commit.hash}, "${commit.subject}", by ${commit.author}. ` : "";
    return `${from}${uncommitted > 0 ? `${plural(uncommitted, "file is", "files are")} not committed.` : ""}`.trim();
  },
  approveAndStart: "Approve and start",
  approve: "Approve",
  startWithout: "Start without them",
  showChanges: "Show the changes",
  waiting: "Waiting for you",
  nothingWaits: "Nothing waits for you",
  declined: "You started without this version",
  /** A thing that cannot be compared: why, then what it means. */
  held: (held: NonNullable<SetupWaits["held"]>) => `${libraryMessages.held(held)}. Agents start without it.`,
  notShown: "Too long to show here, or it may hold a secret",
  beforeNotKept: "The version you approved was not kept",
  /** The answer to a press when something changed meanwhile. */
  changed: "Something changed since this was shown. Look at it again.",
  notSaved: "dummyPlane could not save this. It counts until you close the app, then you will be asked again.",
  fault: "dummyPlane could not read what you approved before. This is its own fault, not a change in the project.",
  subfoldersNotSearched: "Skills in subfolders were not looked for, as git did not answer",
});

const cap = (word: string) => word[0].toUpperCase() + word.slice(1);
