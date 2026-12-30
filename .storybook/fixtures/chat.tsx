/*
 * What the chat's stories stand on (src/chat): a conversation as the engine's list gives it, the steps' results, and the
 * actions, which say in the console what a click would have asked of the engine.
 */
import { useMemo, useState, type ReactNode } from "react";
import { ChatCard } from "@/chat/ChatCard";
import type { ChatActions, ChatShown } from "@/chat/shown";
import type { ChatCommand } from "@/engine/commandList";
import type { FeedRow } from "@/engine/feed";
import type { ChatTool } from "@/engine/reducer";
import type { StepDetail } from "@/engine/toolResult";
import { chatWord } from "@/chat/chatWord";
import { ChatFoot, ChatHeader } from "@/nodes/terminal/ChatNode";
import { modesShown } from "@/chat/useChatShown";
import type { TerminalPayload } from "@/nodes/types";
import { NodeBox } from "./nodes";

const FOLDER = "D:/Projects/example-project";
const at = { run: 1, at: 0 };

export const ask = (id: string, text: string, more: object = {}): FeedRow => ({ kind: "message", id, entry: { kind: "message", id, role: "user", text, streaming: false, ...at, ...more } });
export const say = (id: string, text: string): FeedRow => ({ kind: "message", id, entry: { kind: "message", id, role: "assistant", text, streaming: false, ...at } });
export const step = (id: string, more: Partial<ChatTool>): ChatTool => ({ kind: "tool", id, type: "dynamic_tool", title: null, status: "completed", ...at, ...more });
export const ran = (id: string, input: string, status = "completed") => step(id, { type: "command_execution", input, status });
export const edited = (id: string, path: string, status = "completed") => step(id, { type: "file_change", fileName: `${FOLDER}/${path}`, status });
export const read = (id: string, path: string) => step(id, { toolName: "Read", fileName: `${FOLDER}/${path}` });
export const searched = (id: string, input: string) => step(id, { toolName: "Grep", input });
export const work = (id: string, steps: ChatTool[], more: Partial<Extract<FeedRow, { kind: "work" }>> = {}): FeedRow => ({ kind: "work", id, run: 1, steps, live: false, files: new Set(steps.filter((s) => s.type === "file_change").map((s) => s.fileName)).size, ms: 94_000, ...more });
export const request = (id: string, requestKind: string, prompt: string): FeedRow => ({ kind: "request", id, entry: { kind: "request", id, requestId: id, requestKind, prompt, ...at } });

export const ASKED = ask("q1", "The redirect after sign-in loops back to /login. Find why, fix it, and add a test. Move the board card as you go.");
export const FOUND = say("a1", "The guard redirects every request without a session, the login page included, so the redirect target sends you back again. I'll exempt `/login` and encode the return path.");

const LOOKED = [searched("s1", "redirect("), read("s2", "src/auth/guard.ts"), read("s3", "src/auth/session.ts"), step("s4", { toolName: "mcp__dummyplane__move_board_card", title: "Move Board Card" })];
const CHANGED = [edited("s5", "src/auth/guard.ts"), edited("s6", "src/auth/session.ts"), edited("s7", "tests/auth.test.ts")];

/** At work: what it looked at and changed, the test run under way last. */
export const WORKING: FeedRow[] = [ASKED, work("w1", LOOKED, { ms: 21_000 }), FOUND, work("w2", [...CHANGED, ran("s8", "pnpm tsc --noEmit"), ran("s9", "pnpm vitest run src/auth", "running")], { live: true, ms: null })];

/** Over: its steps folded, one of them failed on the way, its answer in view. */
export const FINISHED: FeedRow[] = [
  ASKED,
  work("w1", LOOKED, { ms: 21_000 }),
  FOUND,
  work("w2", [...CHANGED, ran("s8", "pnpm vitest run src/auth", "failed"), edited("s10", "src/auth/guard.ts"), ran("s9", "pnpm vitest run src/auth")]),
  say(
    "a2",
    "Fixed. Signing in now returns to the page you asked for.\n\n- `src/auth/guard.ts` lets `/login` through and encodes the return path\n- `tests/auth.test.ts` covers the loop and a path with a query\n\nAll 42 tests in `src/auth` pass. One thing to know: links saved with the old `?redirect=` still work, I kept reading it.",
  ),
];

/** Every kind of row: a plan, sub-agents, a request that was answered, a line of the engine's own. */
export const EVERYTHING: FeedRow[] = [
  ask("q1", "Rework the sign-in page. Split it if that helps."),
  {
    kind: "plan",
    id: "p1",
    steps: [
      { title: "Read the sign-in flow", state: "done" },
      { title: "Split the form from the page", state: "doing" },
      { title: "Cover the error states", state: "todo" },
    ],
  },
  {
    kind: "agents",
    id: "g1",
    run: 1,
    agents: [
      { id: "g1a", title: "List every place that opens the sign-in page", status: "done", childThreadId: "c1", prompt: "Read what is there, then say what you found.", result: "All read: **two** things to change." },
      { id: "g1b", title: "Write the tests of the error states", status: "running", childThreadId: "c2", prompt: "Read what is there, then say what you found.", result: "" },
      { id: "g1c", title: "Check the contrast of the error text", status: "failed", childThreadId: "c3", prompt: "Read what is there, then say what you found.", result: "All read: **two** things to change." },
    ],
  },
  request("r1", "command", "pnpm add zod"),
  { kind: "notice", id: "n1", entry: { kind: "notice", id: "n1", type: "system_notice", text: "The tool server example-docs needs a sign-in", status: "completed", ...at } },
  say("a1", "The form stands on its own now. I wait for the tests before I touch the error states."),
];

const GUARD = ["export function guard(request: Request, session: Session | null) {", '  const path = new URL(request.url).pathname;', '  if (session || path.startsWith("/login")) return next();', "  return redirect(`/login?next=${encodeURIComponent(path)}`);", "}"];
export const DETAILS: Record<string, StepDetail> = {
  s1: {
    kind: "matches",
    files: [
      { path: "src/auth/guard.ts", matches: [{ line: 18, column: 10, text: '  return redirect("/login?next=" + path);' }] },
      {
        path: "src/auth/session.ts",
        matches: [
          { line: 44, column: 5, text: "    redirect(target)," },
          { line: 61, column: 5, text: "    redirect(home)," },
        ],
      },
    ],
  },
  s2: { kind: "file", path: `${FOLDER}/src/auth/guard.ts`, startLine: 15, lines: GUARD },
  s8: { kind: "command", command: "pnpm vitest run src/auth", output: " ❯ tests/auth.test.ts (12 tests | 1 failed)\n   × returns to the page that was asked for\n     expected '/login?next=%2Forders' to be '/orders'\n\n Tests  1 failed | 41 passed (42)" },
  s9: { kind: "command", command: "pnpm vitest run src/auth", output: " ✓ tests/auth.test.ts (12 tests) 310ms\n ✓ tests/session.test.ts (30 tests) 522ms\n\n Tests  42 passed (42)" },
};

const FAILED = new Set(["s8"]);

/** A chat as its parts draw it; a story says only what differs. */
export const shownOf = (more: Partial<ChatShown> = {}): ChatShown => ({
  name: "Quill",
  link: { state: "ready" },
  rows: FINISHED,
  phase: "idle",
  approvals: [],
  questions: [],
  secrets: [],
  folder: FOLDER,
  canGoBack: () => false,
  files: [],
  outcomeOf: () => "allowed",
  stepFailed: (id) => more.phase !== "running" && FAILED.has(id),
  queued: [],
  errors: [],
  draft: "",
  model: "claude-sonnet-5-5",
  mode: "auto",
  threadMode: "auto",
  ...more,
});

export const log = (name: string) => (...args: unknown[]) => console.info(`chat: ${name}`, ...args);
const taken = (name: string) => (...args: unknown[]) => (log(name)(...args), Promise.resolve(true));
/** What the chat's field offers after a slash. */
const COMMANDS: ChatCommand[] = [
  { name: "compact", description: "Free up context by summarizing the conversation so far", skill: false },
  { name: "context", description: "Show what fills the context", skill: false },
  { name: "usage", description: "Show the session's cost and the plan's limits", skill: false },
  { name: "code-review", description: "Review the current diff for bugs, at the effort given", skill: true },
  { name: "dummyplane:release-notes", description: "Write the notes of a release from its commits", skill: true },
  { name: "frontend-design", description: "Build a page that does not look like every other", skill: true },
  { name: "commit", description: "Commit what changed, one step at a time", skill: false },
  { name: "goal", description: "Keep working until a condition holds", skill: false },
  { name: "init", description: "Write a first guide to this code base", skill: false },
  { name: "loop", description: "Run a prompt again on an interval", skill: false },
  { name: "security-review", description: "Review the branch's changes for security", skill: false },
];
const ACTIONS: ChatActions = {
  setDraft: log("draft"),
  send: log("send"),
  stop: log("stop"),
  attach: log("attach"),
  retryFile: log("send the file again"),
  removeFile: log("remove the file"),
  commands: () => Promise.resolve(COMMANDS),
  pasted: log("pasted"),
  setModel: log("model"),
  setEffort: log("effort"),
  setSwitch: log("switch"),
  setMode: log("mode"),
  goOnWithout: () => (log("go on without it")(), Promise.resolve("missing" as const)),
  tryPicksAgain: () => (log("try the picks again")(), Promise.resolve("missing" as const)),
  sendAgain: log("send again"),
  discard: log("remove"),
  answer: taken("answer"),
  answerQuestion: taken("answer the question"),
  dismissQuestion: taken("skip the question"),
  sendSecret: (id) => (log("secret")(id), Promise.resolve()),
  goBack: taken("go back"),
  openStep: (id) => Promise.resolve(DETAILS[id] ?? null),
  retry: log("try again"),
  close: log("close the card"),
  queue: { edit: taken("edit"), remove: taken("remove"), move: taken("move"), steer: taken("send now"), resume: taken("resume") },
};

/** Its field, its model and its effort are live: what is typed shows, what is chosen stays. */
export function useStoryChat(first: ChatShown): { shown: ChatShown; actions: ChatActions } {
  const [draft, setDraft] = useState(first.draft);
  const [model, setModel] = useState(first.model);
  const [effort, setEffort] = useState(first.effort);
  const [picked, setMode] = useState(first.nextMode);
  const works = first.phase === "running";
  // As the chat does it: at rest a pick counts at once, at work a looser one waits.
  const modes = works || picked === undefined ? modesShown(first.threadMode, picked) : { mode: picked, threadMode: picked };
  return { shown: { ...first, draft, model, effort, nextMode: undefined, ...modes }, actions: { ...ACTIONS, setDraft, setModel, setEffort, setMode, send: () => setDraft("") } };
}

export const chatPayload = (name: string, model: string): TerminalPayload => ({ title: "Sign-in loop", name, agent: "claude", cwd: FOLDER, shell: "default", command: "", engine: { threadId: `thread-${name}`, model } });

/** The canvas's card, at a node's size. */
export function CardStory({ chat, width = 480, height = 560, children }: { chat?: Partial<ChatShown>; width?: number; height?: number; children?: ReactNode }) {
  const { shown, actions } = useStoryChat(shownOf(chat));
  const payload = useMemo(() => chatPayload(shown.name, shown.model), [shown.name, shown.model]);
  const word = chatWord(shown);
  return (
    <NodeBox width={width} height={height}>
      <ChatCard
        nodeId="story-chat"
        header={<ChatHeader nodeId="story-chat" payload={payload} />}
        foot={
          <ChatFoot nodeId="story-chat" payload={payload} label={word.label} tone={word.tone} mode={shown.mode} nextMode={shown.nextMode} threadMode={shown.threadMode} works={shown.phase === "running"} setMode={actions.setMode} />
        }
        modeInFoot
        shown={shown}
        actions={actions}
      >
        {children}
      </ChatCard>
    </NodeBox>
  );
}
