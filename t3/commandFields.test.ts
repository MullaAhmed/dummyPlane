// The gate refuses a whole command for one field it does not list (t3/gate.json): the button that sends it then does
// nothing, as the check on a changed waiting message did. So every field the page can put in a command (t3/fields.mjs)
// must be one the gate takes, or stand below with what the person meets.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { contractFields, insideFields, madeOf, sentFields } from "./fields.mjs";

type Fields = Record<string, string[]>;
const read = <T>(name: string) => JSON.parse(readFileSync(join(__dirname, name), "utf8")) as T;
const sent = read<{ madeOf: object; launch: string[]; inside: Fields; projects: Fields; commands: Fields }>("command-fields.json");
const gate = read<{ commands: Record<string, string>; commandFields: Fields; projectFields: Fields; rpcFields: Fields; nestedFields: Fields }>("gate.json");

/** Refused, and why that is right or known: a field, or a whole command ("*"). Never add one that a button of the page sends without saying what the person meets. */
const REFUSED: Record<string, string[]> = {
  // A guest's message answered, a share: no guests here (thread.guest-share.* is refused).
  // The page's own /clear (freshContext): every message after it is refused until its banner is closed.
  // The /compact before a message in a large chat left for an hour (idleCompaction): refused, and the message with it.
  "message.dispatch": ["freshContext", "guestMessageId", "idleCompaction"],
  "thread.guest-message.dismiss": ["*"],
  "thread.guest-share.close": ["*"],
  // A chat is made by a launch, which the app is asked: no button of the page sends this one.
  "thread.create": ["createdBy", "creationSource"],
  // Where a chat works is dummyPlane's (a branch the page sees change by itself is refused unseen). "Resume at reset", "Snooze until reset" and a
  // pull request linked by hand end on a toast with the gate's words.
  "thread.metadata.update": ["branch", "expectedEmpty", "limitRecovery", "linkedPullRequest", "worktreePath"],
  // The chat each makes has no card; neither is offered (ChatRightPanel.tsx, RightPanelTabs.tsx).
  "thread.fork": ["*"],
  "thread.merge_back": ["*"],
  // A worktree the engine would make, and tools dummyPlane gives: no button of the page.
  "prepared-run.retry": ["*"],
  "thread.tool-overrides.set": ["*"],
  // A project's scripts and folders run or read by themselves; the pages that change them are not drawn.
  "project.create": ["scripts", "trackedFolders"],
  "project.update": ["scripts", "trackFolders", "trackedFolders", "untrackFolders"],
  "project.delete": ["*"],
  // "New chat in group": its first message is refused; the words stay, and a line at the top says it is kept off.
  // `reuseExistingThread`: a launch that goes on from a chat that is.
  launch: ["group", "reuseExistingThread"],
  // A worktree the engine would make.
  "/workspaceStrategy": ["baseRef", "repositories", "startFromOrigin"],
};

const over = (fields: string[], allowed: string[] | undefined) => (allowed ? fields.filter((field) => !allowed.includes(field)) : ["*"]);

it("is written from the source and the patches the manifest names (else: node t3/fields.mjs)", () => {
  expect(sent.madeOf).toEqual(madeOf(read("manifest.json")));
});

it("sends no field the gate refuses, but for those known", () => {
  const refused = Object.fromEntries(
    [
      ...Object.entries(sent.commands).map(([type, fields]) => [type, over(fields, gate.commands[type] === "refuse" ? undefined : gate.commandFields[type])] as const),
      ...Object.entries(sent.projects).map(([type, fields]) => [type, over(fields, gate.projectFields[type])] as const),
      ["launch", over(sent.launch, gate.rpcFields["orchestration.launchThread"])] as const,
      ...Object.entries(sent.inside).map(([name, fields]) => [`/${name}`, over(fields, gate.nestedFields[`/${name}`])] as const),
    ].filter(([, fields]) => fields.length > 0),
  );
  expect(refused).toEqual(REFUSED);
});

it("reads every field a command may carry: behind a condition, from a whole input, through the shared sender", () => {
  const contract = contractFields([
    `export const OrchestrationV2Command = Schema.Union([
      Schema.Struct({ type: Schema.Literal("a.edit"), ...Base, text: Schema.String, model: Schema.String }),
      Schema.Struct({ type: Schema.Literal("b.mark"), ...Base, on: Schema.Struct({ type: Schema.Literal("a.edit"), inner: Schema.String }) }),
      Schema.Struct({ type: Schema.Literal("c.stop"), ...Base }),
    ]); const Base = { commandId: CommandId, threadId: ThreadId };`,
  ]);
  expect(contract).toEqual({ "a.edit": ["commandId", "threadId", "text", "model"], "b.mark": ["commandId", "threadId", "on"], "c.stop": ["commandId", "threadId"] });
  const source = `
    const simpleThreadCommand = (type, input) => dispatch({ type, commandId, threadId: input.threadId });
    export const stop = simpleThreadCommand("c.stop", input);
    dispatch({ type: "a.edit", commandId, text: input.text, ...(input.model ? { model: input.model } : {}) });
    dispatch({ type: "b.mark", ...input });
    mutateProject({ type: "p.update", ...(input.on === undefined ? {} : { on: input.on }) });
    const dispatchMode = queued ? ({ type: "queue" } as const) : ({ type: "start", at: 1 } as const);
    const workspaceStrategy = { type: "root" as const, ...(branch ? { branch } : {}) };
    request(METHODS.launchThread, { commandId, initialMessage: { text: input.text }, workspaceStrategy });`;
  expect(sentFields(source, contract)).toEqual({
    commands: { "c.stop": ["commandId", "threadId"], "a.edit": ["commandId", "text", "model"], "b.mark": ["commandId", "threadId", "on"] },
    projects: { "p.update": ["on"] },
    launch: ["commandId", "initialMessage", "workspaceStrategy"],
  });
  expect(insideFields(source)).toEqual({ dispatchMode: ["type", "at"], initialMessage: ["text"], workspaceStrategy: ["type", "branch"] });
});
