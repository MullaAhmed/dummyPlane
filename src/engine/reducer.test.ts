import { describe, expect, it } from "vitest";
import raw from "./fixtures/thread-stream.json";
import {
  activeRun,
  applyItem,
  chatPhase,
  emptyChat,
  fromSnapshot,
  pendingApprovals,
  withError,
  withSendFailed,
  withSent,
  withStopAsked,
  type ChatMessage,
  type ChatState,
} from "./reducer";

// A real 4-turn chat with the engine (D:/temp/t3/engine/spike/s2.mjs): a file written after Allow, a board tool, a
// file refused (Deny), an essay stopped mid-way, a follow-up. Trimmed to the items the chat reads.
type Item = { kind: string; sequence?: number; snapshotSequence?: number; event?: { type: string; payload: Record<string, unknown> } };
const STREAM = raw as unknown as Item[];

const seqOf = (item: Item) => item.sequence ?? item.snapshotSequence ?? 0;
const upTo = (sequence: number) => STREAM.filter((item) => seqOf(item) <= sequence).reduce(applyItem, emptyChat);
/** `from` taken on with the items after `after`, up to `until`. */
const onTo = (from: ChatState, after: number, until: number) => STREAM.filter((item) => seqOf(item) > after && seqOf(item) <= until).reduce(applyItem, from);
const whole = () => STREAM.reduce(applyItem, emptyChat);
const messages = (state: ChatState) => state.entries.filter((entry): entry is ChatMessage => entry.kind === "message");
const ESSAY = "message:provider:claudeAgent:native-item:msg_011Ci7rVuCKK3NZGji7gWEds%3Atext%3A0";

describe("a chat built from the engine's stream", () => {
  it("draws the four turns in order: each user message, then what its run did and said", () => {
    const state = whole();
    const said = messages(state).map((m) => [m.role, m.text.slice(0, 24)]);
    expect(said).toEqual([
      ["user", "Create hello.txt contain"],
      ["assistant", "I'll start by writing th"],
      ["assistant", "Done: hello.txt created "],
      ["user", "Create no.txt with the W"],
      ["assistant", "REFUSED."],
      ["user", "Write a 1500 word essay "],
      ["assistant", "# The Enduring Legacy of"],
      ["user", "Which file did you creat"],
      ["assistant", "hello.txt"],
    ]);
    expect(messages(state).every((m) => !m.streaming && !m.pending)).toBe(true);
  });

  it("keeps the first message, which only the snapshot holds", () => {
    expect(messages(upTo(10))).toEqual([expect.objectContaining({ role: "user", text: expect.stringMatching(/^Create hello\.txt/) })]);
    expect(upTo(10).launched).toBe(true);
  });

  it("appends the live text at its offset, and a piece sent again does not double it", () => {
    const state = whole();
    const essay = messages(state).find((m) => m.id === ESSAY)!;
    expect(essay.text).toHaveLength(3101);
    const again = STREAM.find((item) => item.kind === "text-delta" && (item as { offset?: number }).offset === 1266)!;
    expect(messages(applyItem({ ...state, snapshotSequence: -1 }, again)).find((m) => m.id === ESSAY)!.text.length).toBeLessThan(3101);
    // Resent from its offset, the text is cut there and the piece added: never appended twice.
    expect(messages(applyItem({ ...state, snapshotSequence: -1 }, again)).find((m) => m.id === ESSAY)!.text).toBe(essay.text.slice(0, 1266 + 704));
  });

  it("ends a reply's streaming when its run stops, though the engine never updates it again", () => {
    const stopped = upTo(166);
    const essay = messages(stopped).find((m) => m.id === ESSAY)!;
    expect(essay.streaming).toBe(false);
  });

  it("shows tool rows and the engine's own notices, not its thinking nor its workspace step", () => {
    const state = whole();
    const tools = state.entries.filter((e) => e.kind === "tool");
    expect(tools.map((t) => (t.kind === "tool" ? [t.type, t.title ?? t.toolName ?? t.fileName, t.status] : []))).toEqual([
      ["file_change", "D:\\temp\\t3\\engine\\repo\\hello.txt", "completed"],
      ["dynamic_tool", "ToolSearch", "completed"],
      ["dynamic_tool", "Move Board Card", "completed"],
      ["file_change", "D:\\temp\\t3\\engine\\repo\\no.txt", "failed"],
    ]);
    const notices = state.entries.filter((e) => e.kind === "notice").map((e) => (e.kind === "notice" ? e.text : ""));
    expect(notices).toEqual([expect.stringMatching(/needs a sign-in/), "Interrupted"]);
  });
});

describe("approvals", () => {
  it("shows a request with its words once both came, and lets it go when it is answered", () => {
    expect(pendingApprovals(upTo(41))).toEqual([expect.objectContaining({ kind: "file-change", status: "pending" })]);
    expect(pendingApprovals(upTo(41))[0].prompt).toBeUndefined();
    expect(pendingApprovals(upTo(42))).toEqual([expect.objectContaining({ kind: "file-change", prompt: "hello.txt" })]);
    expect(pendingApprovals(upTo(43))).toEqual([]);
  });

  it("names a command by what it would run", () => {
    expect(pendingApprovals(upTo(58))).toEqual([expect.objectContaining({ kind: "command", prompt: expect.stringMatching(/move_board_card/) })]);
    expect(pendingApprovals(whole())).toEqual([]);
  });
});

describe("the transcript's record of each request", () => {
  it("keeps a line where each request was asked, with what it asked", () => {
    const lines = whole().entries.filter((e) => e.kind === "request");
    expect(lines.map((l) => (l.kind === "request" ? [l.requestKind, l.prompt?.slice(0, 30), l.run] : []))).toEqual([
      ["file-change", "hello.txt", 1],
      ["command", "mcp__dummyplane__move_board_ca", 1],
      ["file-change", "no.txt", 2],
    ]);
  });
});

describe("approvals left behind", () => {
  it("no longer offers a request whose run settled, whatever status the engine left it at", () => {
    const asking = upTo(41);
    expect(pendingApprovals(asking)).toHaveLength(1);
    const settled = applyItem(asking, { kind: "event", sequence: 41.5, event: { type: "run.updated", payload: { id: "run:thread:77f29052-2d53-46a9-9b76-4e4bdab75e85:ordinal:1", ordinal: 1, status: "interrupted" } } });
    expect(pendingApprovals(settled)).toEqual([]);
  });
});

describe("launched", () => {
  it("is launched only by a snapshot that holds the thread itself", () => {
    expect(fromSnapshot(emptyChat, { runs: [], messages: [], turnItems: [], runtimeRequests: [] }, 1).launched).toBe(false);
    expect(fromSnapshot(emptyChat, { thread: { id: "t1" }, runs: [], messages: [] }, 1).launched).toBe(true);
  });
});

describe("runs", () => {
  it("follows the newest run: a late update of the stopped one does not take it back", () => {
    // Seq 176 creates run 4, seq 185 is run 3's late "interrupted", seq 188 sets run 4 running.
    expect(activeRun(upTo(176))?.ordinal).toBe(4);
    expect(activeRun(upTo(185))?.ordinal).toBe(4);
    expect(chatPhase(upTo(185))).toBe("running");
    expect(chatPhase(whole())).toBe("idle");
  });

  it("reads Stopping from the click until that run settles, then Stopped: the engine wrote the person's own Stop", () => {
    const running = upTo(139);
    const run3 = activeRun(running)!;
    expect(run3.ordinal).toBe(3);
    const asked = withStopAsked(running, run3.id);
    expect(chatPhase(asked)).toBe("stopping");
    // Text still arrives meanwhile: it is still stopping.
    expect(chatPhase(onTo(asked, 139, 159))).toBe("stopping");
    const settled = onTo(asked, 139, 166);
    expect(chatPhase(settled)).toBe("stopped");
    expect(settled.stopping).toEqual([]);
  });

  it("counts a status it does not know as running", () => {
    const state = applyItem(emptyChat, { kind: "event", sequence: 1, event: { type: "run.created", payload: { id: "run:x:ordinal:1", ordinal: 1, status: "preparing" } } });
    expect(chatPhase(state)).toBe("running");
  });
});

describe("what is sent from here", () => {
  it("draws a sent message at once, last, and the engine's echo of it takes its place in its run", () => {
    const state = upTo(76);
    const sent = withSent(state, "ba4e2053-87ea-49d0-8ddb-44a4800f67ea", "Create no.txt with the Write tool. If refused do not retry, reply REFUSED.");
    expect(messages(sent).slice(-1)[0]).toEqual(expect.objectContaining({ pending: true, role: "user" }));
    const echoed = onTo(sent, 76, 83);
    const echo = messages(echoed).find((m) => m.id === "ba4e2053-87ea-49d0-8ddb-44a4800f67ea")!;
    expect(echo.pending).toBeUndefined();
    expect(echo.run).toBe(2);
    expect(messages(echoed).filter((m) => m.id === echo.id)).toHaveLength(1);
  });

  it("takes back a message that did not reach the engine", () => {
    const sent = withSent(emptyChat, "m1", "hi");
    expect(messages(withSendFailed(sent, "m1"))).toEqual([]);
  });
});

describe("a chat reopened after a restart", () => {
  it("shows its whole history from the snapshot alone (a snapshot made of the chat's final items)", () => {
    const live = whole();
    // The engine's snapshot of the finished thread, made of each record's latest payload: the stream holds only a first one.
    const last = new Map<string, Record<string, unknown>>();
    for (const item of STREAM) if (item.kind === "event" && item.event) last.set(`${item.event.type.split(".")[0]}:${String(item.event.payload.id)}`, item.event.payload);
    const of = (kind: string) => [...last].filter(([key]) => key.startsWith(`${kind}:`)).map(([, payload]) => payload);
    const essay = messages(live).find((m) => m.id === ESSAY)!;
    const projection = {
      runs: of("run"),
      messages: [
        ...(STREAM[0] as unknown as { projection: { messages: unknown[] } }).projection.messages,
        ...of("message").map((m) => (m.id === ESSAY ? { ...m, text: essay.text, streaming: false } : m)),
      ],
      turnItems: [...(STREAM[0] as unknown as { projection: { turnItems: unknown[] } }).projection.turnItems, ...of("turn-item")],
      runtimeRequests: of("runtime-request"),
    };
    const reopened = applyItem(emptyChat, { kind: "snapshot", snapshotSequence: 207, projection });
    const shape = (state: ChatState) => state.entries.map((e) => [e.kind, e.id, e.kind === "message" ? e.text : ""]);
    expect(shape(reopened)).toEqual(shape(live));
    expect(chatPhase(reopened)).toBe("idle");
    expect(pendingApprovals(reopened)).toEqual([]);
    // What came before the snapshot is not applied twice.
    expect(applyItem(reopened, STREAM[5])).toBe(reopened);
  });

  it("keeps a message sent from here that the snapshot does not hold yet", () => {
    const sent = withSent(emptyChat, "m1", "hi");
    const state = fromSnapshot(sent, { runs: [], messages: [], turnItems: [], runtimeRequests: [] }, 3);
    expect(messages(state)).toEqual([expect.objectContaining({ id: "m1", pending: true })]);
  });
});

describe("what a chat says went wrong", () => {
  const event = (type: string, payload: Record<string, unknown>, runId?: string) => ({ kind: "event", event: { type, payload, ...(runId ? { runId } : {}) } });
  const REFUSED = "This question needs an answer. Answer it or stop the turn.";
  const running = applyItem(emptyChat, event("run.updated", { id: "r1", ordinal: 1, status: "running" }));
  const asked = applyItem(running, event("runtime-request.updated", { id: "q1", kind: "user_input", status: "pending" }, "r1"));

  it("says one refusal once, however often it came", () => {
    expect([REFUSED, "other", REFUSED].reduce(withError, asked).errors).toEqual(["other", REFUSED]);
  });

  it("keeps it while the question waits, and drops it once the question is answered", () => {
    const said = withError(asked, REFUSED);
    expect(applyItem(said, event("run.updated", { id: "r1", ordinal: 1, status: "running" })).errors).toEqual([REFUSED]);
    expect(applyItem(said, event("runtime-request.updated", { id: "q1", kind: "user_input", status: "resolved" }, "r1")).errors).toEqual([]);
  });

  it("drops it when the next run begins, not when the one under way ends", () => {
    const ended = applyItem(withError(asked, REFUSED), event("run.updated", { id: "r1", ordinal: 1, status: "interrupted" }));
    expect(ended.errors).toEqual([REFUSED]);
    expect(applyItem(ended, event("run.updated", { id: "r2", ordinal: 2, status: "running" })).errors).toEqual([]);
  });
});

describe("a conversation brought in from a saved session, then gone on with", () => {
  it("keeps its history before the chat's own turns", () => {
    const thread = "import:claudeAgent:s1";
    // As the engine writes both (t3 0.1.16): what was imported is no run's, the chat's own turns are.
    const item = (id: string, type: "user_message" | "assistant_message", ordinal: number, runId: string | null, text: string) => ({ id: `item:${id}`, threadId: thread, type, messageId: id, ordinal, runId, text, status: "completed" });
    const run = "run:thread:s1:ordinal:1";
    const state = applyItem(emptyChat, {
      kind: "snapshot",
      snapshotSequence: 1,
      projection: {
        runs: [{ id: run, ordinal: 1, status: "completed" }],
        turnItems: [item("old-q", "user_message", 1, null, "said in the terminal"), item("old-a", "assistant_message", 2, null, "heard"), item("new-q", "user_message", 1000001, run, "said in the chat"), item("new-a", "assistant_message", 1000002, run, "heard again")],
      },
    });
    expect(state.entries.map((entry) => entry.id)).toEqual(["old-q", "old-a", "new-q", "new-a"]);
  });
});
