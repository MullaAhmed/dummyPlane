// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FeedRow } from "@/engine/feed";
import { cancelEdit } from "@/engine/queuedEdits";
import type { ChatTool, QueuedMessage } from "@/engine/reducer";
import type { StepDetail } from "@/engine/toolResult";
import { MODEL_CHOICES } from "@/mission/router";
import { setAnswerHold } from "@/lib/answerHold";
import { ChatBody } from "./ChatBody";
import { chatWord } from "./chatWord";
import type { ChatShown, ShownApproval } from "./shown";
import { StepDetailView } from "./StepDetailView";
import { actionsOf, shownOf } from "./testShape";

// What a press does, not when it counts: that is unreadAnswers.test.tsx's.
setAnswerHold(0);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLDivElement;

async function draw(element: ReactElement) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(element));
}

/** A chat's body with these things to show; `show` draws it again with others, as the engine's news would. */
async function body(extra: Partial<ChatShown> = {}) {
  const actions = actionsOf();
  await draw(<ChatBody shown={shownOf(extra)} actions={actions} />);
  const show = (next: Partial<ChatShown>) => act(async () => root!.render(<ChatBody shown={shownOf(next)} actions={actions} />));
  return { actions, show };
}

afterEach(async () => {
  await act(async () => root?.unmount());
  // A change under way outlives its card.
  ["r1", "r2"].forEach(cancelEdit);
  root = undefined;
  document.body.replaceChildren();
});

const find = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const all = (selector: string, within: ParentNode = host) => [...within.querySelectorAll<HTMLElement>(selector)];
const button = (text: string, within: ParentNode = host) => all("button", within).find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
const labelled = (label: string, within: ParentNode = host) => all(`button[aria-label="${label}"]`, within) as HTMLButtonElement[];
const click = (target: HTMLElement) => act(async () => target.click());
const field = () => find<HTMLTextAreaElement>(`textarea[aria-label="Message to Quill"]`)!;

/** A key pressed the way the webview sends it: a native keydown that bubbles and can be cancelled. */
const press = (target: Element, key: string, init: KeyboardEventInit = {}) => act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })));

/** Types into a React-controlled field. */
const type = (target: HTMLTextAreaElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(target, value);
    target.dispatchEvent(new Event("input", { bubbles: true }));
  });

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const command = (id: string, input: string, status = "completed"): ChatTool => ({ kind: "tool", id, type: "command_execution", title: null, input, status, run: 1, at: 1 });
const work = (steps: ChatTool[], live = false): FeedRow => ({ kind: "work", id: "work:s1", run: 1, steps, live, files: 0, ms: live ? null : 3000 });
const six = Array.from({ length: 6 }, (_, i) => command(`s${i + 1}`, `echo ${i + 1}`));
const lines = () => all("[data-chat-tool]").map((li) => li.textContent);
const stepButton = () => find<HTMLButtonElement>("[data-chat-tool] > button")!;
const printed: StepDetail = { kind: "command", command: "echo 1", output: "one\n" };

describe("the agent's steps", () => {
  it("folds a finished run into one line that opens on its steps and closes again", async () => {
    await body({ rows: [work(six.slice(0, 2))] });
    const fold = find<HTMLButtonElement>('[data-work="done"] > button')!;
    expect(fold.textContent).toBe("Ran 2 commands3 s");
    expect(lines()).toHaveLength(0);
    await click(fold);
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    expect(lines()).toEqual(["Ran echo 1", "Ran echo 2"]);
    await click(fold);
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(lines()).toHaveLength(0);
  });

  it("counts a failed step on the folded line", async () => {
    await body({ rows: [work(six.slice(0, 2))], stepFailed: (id) => id === "s2" });
    expect(find('[data-work="done"] > button')!.textContent).toContain("1 failed");
  });

  it("folds what a live run has done as soon as it is done, with the step under way alone in sight", async () => {
    const running = command("s7", "echo 7", "running");
    const { show } = await body({ rows: [work([...six, running], true)], phase: "running", stepFailed: (id) => id === "s2" });
    const fold = () => find<HTMLButtonElement>('[data-work="live"] > button')!;
    expect(fold().textContent).toBe("Ran 6 commands1 failed");
    expect(lines()).toEqual(["Running echo 7"]);
    await show({ rows: [work([...six, command("s7", "echo 7")], true)] });
    expect(fold().textContent).toContain("Ran 7 commands");
    expect(lines()).toHaveLength(0);
    expect(find('[data-work="live"]')!.textContent).toContain("Thinking…");
  });

  it("keeps the steps the reader opened in sight while the run goes on", async () => {
    const { show } = await body({ rows: [work(six.slice(0, 2), true)], phase: "running" });
    await click(find('[data-work="live"] > button')!);
    expect(lines()).toHaveLength(2);
    await show({ rows: [work(six.slice(0, 3), true)] });
    expect(lines()).toHaveLength(3);
    await show({ rows: [work(six.slice(0, 3))] });
    expect(lines()).toHaveLength(3);
  });

  it("does not say Thinking while the agent waits for the person, unless it is a sub-agent that waits", async () => {
    const live: FeedRow[] = [{ kind: "work", id: "work:thinking:1", run: 1, steps: [], live: true, files: 0, ms: null }];
    const approval = { id: "a1", kind: "command", text: "npm test", cut: false, hidden: [] };
    await body({ phase: "running", rows: live, approvals: [approval] });
    expect(host.textContent).not.toContain("Thinking…");
    const question = { requestId: "q1", threadId: "t", viaMessage: false, questions: [{ id: "a", header: "", question: "Which?", options: [] }] };
    await act(async () => root!.render(<ChatBody shown={shownOf({ phase: "running", rows: live, questions: [question] })} actions={actionsOf()} />));
    expect(host.textContent).not.toContain("Thinking…");
    await act(async () => root!.render(<ChatBody shown={shownOf({ phase: "running", rows: live, approvals: [{ ...approval, from: "Scout" }] })} actions={actionsOf()} />));
    expect(host.textContent).toContain("Thinking…");
  });

  it("says Thinking for a live row with no step yet", async () => {
    await body({ rows: [work([], true)], phase: "running" });
    expect(find('[data-work="thinking"]')!.textContent).toBe("Thinking…");
  });

  it("asks for a step's detail when it is opened, and shows it", async () => {
    const { actions } = await body({ rows: [work([command("s1", "echo 1", "running")], true)] });
    vi.mocked(actions.openStep).mockResolvedValue(printed);
    await click(stepButton());
    expect(actions.openStep).toHaveBeenCalledExactlyOnceWith("s1");
    expect(find('[data-step-detail="command"]')!.textContent).toBe("echo 1one");
  });

  it("says there is nothing more to show when the step has no detail", async () => {
    await body({ rows: [work([command("s1", "echo 1", "running")], true)] });
    await click(stepButton());
    expect(find('[data-chat-tool] [role="status"]')!.textContent).toBe("Nothing more to show");
    expect(find("[data-step-detail]")).toBeNull();
  });

  it("says a step could not be read when reading it fails", async () => {
    const { actions } = await body({ rows: [work([command("s1", "echo 1", "running")], true)] });
    vi.mocked(actions.openStep).mockRejectedValue(new Error("gone"));
    await click(stepButton());
    expect(find('[data-chat-tool] [role="status"]')!.textContent).toBe("Could not read this step");
  });

  it("does not draw an answer that comes after the step was closed", async () => {
    const answer = deferred<StepDetail | null>();
    const { actions } = await body({ rows: [work([command("s1", "echo 1", "running")], true)] });
    vi.mocked(actions.openStep).mockReturnValue(answer.promise);
    await click(stepButton());
    expect(find('[data-chat-tool] [role="status"]')!.textContent).toBe("Reading…");
    await click(stepButton());
    await act(async () => answer.resolve(printed));
    expect(find("[data-step-detail]")).toBeNull();
    expect(find('[data-chat-tool] [role="status"]')).toBeNull();
  });

  it("keeps a step the reader opened in sight when its run ends", async () => {
    const { actions, show } = await body({ rows: [work([command("s1", "echo 1", "running")], true)], phase: "running" });
    vi.mocked(actions.openStep).mockResolvedValue(printed);
    await click(stepButton());
    await show({ rows: [work(six.slice(0, 1))] });
    expect(find("[data-step-detail]")).not.toBeNull();
  });

  it("shows the first 200 lines of a long detail, and the rest on a click", async () => {
    await draw(<StepDetailView detail={{ kind: "file", path: "C:/Projects/example-project/src/long.ts", startLine: null, lines: Array.from({ length: 203 }, (_, i) => `line ${i + 1}`) }} />);
    expect(all("pre > div")).toHaveLength(200);
    await click(button("Show 3 more lines")!);
    expect(all("pre > div")).toHaveLength(203);
    expect(button("Show 3 more lines")).toBeUndefined();
  });
});

describe("the pinned approval", () => {
  const first: ShownApproval = { id: "a1", kind: "command", text: "rm notes.txt", cut: true, hidden: ["U+200B"] };
  const second: ShownApproval = { id: "a2", kind: "file-change", text: "README.md", cut: false, hidden: [] };
  const card = () => find("[data-pinned-approval]")!;

  it("shows the oldest with its words, counts the others, and says what cannot be seen", async () => {
    await body({ approvals: [first, second, { ...second, id: "a3" }] });
    expect(all("[data-pinned-approval]")).toHaveLength(1);
    expect(card().querySelector("code")!.textContent).toBe("rm notes.txt");
    expect(card().textContent).toContain("Wants to run a command");
    expect(card().textContent).toContain("2 more requests wait");
    expect(card().textContent).toContain("It holds characters you cannot see: U+200B. Its middle is left out here: it is very long");
  });

  it("answers accept on Allow and shuts both buttons while the answer is on its way", async () => {
    const answer = deferred<boolean>();
    const { actions } = await body({ approvals: [first] });
    vi.mocked(actions.answer).mockReturnValue(answer.promise);
    await click(button("Allow")!);
    expect(actions.answer).toHaveBeenCalledExactlyOnceWith("a1", "accept");
    expect(button("Allow")!.disabled).toBe(true);
    expect(button("Deny")!.disabled).toBe(true);
    await act(async () => answer.resolve(true));
    expect(button("Allow")!.disabled).toBe(true);
  });

  it("opens the buttons again when the answer did not reach the engine or failed", async () => {
    const { actions } = await body({ approvals: [first] });
    for (const settle of ["false", "rejected"]) {
      const answer = deferred<boolean>();
      vi.mocked(actions.answer).mockReturnValue(answer.promise);
      await click(button("Allow")!);
      expect(button("Allow")!.disabled).toBe(true);
      await act(async () => (settle === "false" ? answer.resolve(false) : answer.reject(new Error("lost"))));
      expect(button("Allow")!.disabled).toBe(false);
      expect(button("Deny")!.disabled).toBe(false);
    }
  });

  it("offers the next request with its buttons open once the first is settled", async () => {
    const { show } = await body({ approvals: [first, second] });
    await click(button("Allow")!);
    await show({ approvals: [second] });
    expect(card().querySelector("code")!.textContent).toBe("README.md");
    expect(button("Allow")!.disabled).toBe(false);
  });
});

describe("the messages that wait their turn", () => {
  const queued = (held = false): QueuedMessage[] => [
    { runId: "r1", messageId: "m1", text: "And the tests", held },
    { runId: "r2", messageId: "m2", text: "Then the docs", held },
  ];
  const queue = () => find("[data-chat-queue]")!;
  const rows = () => all("li", queue());
  const editor = () => find<HTMLTextAreaElement>('textarea[aria-label="Change the waiting message"]');

  it("lists them as Next then Then, and can remove one or move the second to the front", async () => {
    const { actions } = await body({ queued: queued(), phase: "running" });
    expect(rows().map((row) => row.textContent)).toEqual(["NextAnd the testsSend now", "ThenThen the docsSend now"]);
    expect(labelled("Move it to the front", rows()[0])).toHaveLength(0);
    await click(labelled("Move it to the front", rows()[1])[0]);
    expect(actions.queue.move).toHaveBeenCalledExactlyOnceWith("r2", "r1");
    await click(labelled("Remove", rows()[1])[0]);
    expect(actions.queue.remove).toHaveBeenCalledExactlyOnceWith("r2");
  });

  it("offers Send now while the agent runs, and not otherwise", async () => {
    const { actions, show } = await body({ queued: queued(), phase: "running" });
    await click(button("Send now", rows()[1])!);
    expect(actions.queue.steer).toHaveBeenCalledExactlyOnceWith("r2");
    for (const phase of ["idle", "queued", "stopping"] as const) {
      await show({ queued: queued(), phase });
      expect(button("Send now", queue())).toBeUndefined();
    }
  });

  it("opens the words in place on Edit, and saves them on Enter", async () => {
    const { actions } = await body({ queued: queued() });
    await click(labelled("Edit", rows()[0])[0]);
    expect(editor()!.value).toBe("And the tests");
    await type(editor()!, "And all the tests");
    await press(editor()!, "Enter");
    expect(actions.queue.edit).toHaveBeenCalledExactlyOnceWith("r1", "And all the tests");
    expect(editor()).toBeNull();
  });

  it("drops the change on Escape and does not let the card go", async () => {
    const { actions } = await body({ queued: queued() });
    await click(labelled("Edit", rows()[0])[0]);
    await type(editor()!, "Something else");
    await press(editor()!, "Escape");
    expect(editor()).toBeNull();
    expect(actions.queue.edit).not.toHaveBeenCalled();
    expect(actions.leave).not.toHaveBeenCalled();
  });

  it("keeps the field open with the words when the save was not taken", async () => {
    const { actions } = await body({ queued: queued() });
    vi.mocked(actions.queue.edit).mockResolvedValue(false);
    await click(labelled("Edit", rows()[0])[0]);
    await type(editor()!, "And all the tests");
    await press(editor()!, "Enter");
    expect(actions.queue.edit).toHaveBeenCalledTimes(1);
    expect(editor()!.value).toBe("And all the tests");
    expect(button("Save")!.disabled).toBe(false);
  });

  const paste = async (field: HTMLElement, file: File) => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { files: [file], getData: () => "" } });
    const above = vi.fn();
    document.addEventListener("paste", above);
    await act(async () => void field.dispatchEvent(event));
    document.removeEventListener("paste", above);
    return { event, above };
  };

  it("takes a picture pasted into the words being changed, named in them, and drops it with the change", async () => {
    const { actions } = await body({ queued: queued() });
    await click(labelled("Edit", rows()[0])[0]);
    const { event, above } = await paste(editor()!, new File(["1"], "shot.png", { type: "image/png" }));
    expect([event.defaultPrevented, above.mock.calls.length]).toEqual([true, 0]);
    expect(editor()!.value).toContain("[Image 1]");
    expect(all("[data-chat-file]", queue())).toHaveLength(1);
    await press(editor()!, "Escape");
    await click(labelled("Edit", rows()[0])[0]);
    expect(editor()!.value).toBe("And the tests");
    expect(all("[data-chat-file]", queue())).toHaveLength(0);
    expect(actions.queue.edit).not.toHaveBeenCalled();
  });

  it("saves a waiting message with fewer files than it had, and leaves them alone when only its words change", async () => {
    const file = (id: string) => ({ id, type: "image" as const, name: `${id}.png`, mimeType: "image/png", sizeBytes: 1 });
    const { actions, show } = await body({ queued: [{ ...queued()[0], text: "See", files: [file("a"), file("b")] }] });
    await click(labelled("Edit", rows()[0])[0]);
    expect(all("[data-chat-file]", queue())).toHaveLength(2);
    await type(editor()!, "See both");
    await press(editor()!, "Enter");
    expect(actions.queue.edit).toHaveBeenLastCalledWith("r1", "See both");
    await show({ queued: [{ ...queued()[0], text: "See", files: [file("a"), file("b")] }] });
    await click(labelled("Edit", rows()[0])[0]);
    await click(labelled("Remove a.png", queue())[0]);
    await click(button("Save")!);
    expect(actions.queue.edit).toHaveBeenLastCalledWith("r1", "See", [file("b")]);
  });

  it("offers Resume and no Send now while they are on hold", async () => {
    const { actions } = await body({ queued: queued(true), phase: "running" });
    expect(queue().textContent).toContain("On hold since you stopped the agent");
    expect(button("Send now", queue())).toBeUndefined();
    await click(button("Resume")!);
    expect(actions.queue.resume).toHaveBeenCalledOnce();
  });
});

describe("the message field", () => {
  it("sends on Enter with no argument", async () => {
    const { actions } = await body({ draft: "Fix the login" });
    await press(field(), "Enter");
    expect(actions.send).toHaveBeenCalledTimes(1);
    expect(vi.mocked(actions.send).mock.calls[0][0]).toBeUndefined();
  });

  it("hands the words to the work under way on Ctrl+Enter, only while the agent runs", async () => {
    const { actions, show } = await body({ draft: "Fix the login", phase: "running" });
    await press(field(), "Enter", { ctrlKey: true });
    expect(actions.send).toHaveBeenCalledExactlyOnceWith({ steer: true });
    for (const phase of ["idle", "queued", "stopping"] as const) {
      await show({ draft: "Fix the login", phase });
      await press(field(), "Enter", { ctrlKey: true });
    }
    expect(actions.send).toHaveBeenCalledTimes(1);
  });

  it("sends nothing while the engine is being reached again, and keeps the words", async () => {
    const { actions } = await body({ draft: "half a thought", phase: "running", link: { state: "reconnecting" } });
    await press(field(), "Enter");
    await press(field(), "Enter", { ctrlKey: true });
    expect(actions.send).not.toHaveBeenCalled();
    expect(actions.setDraft).not.toHaveBeenCalled();
    expect(field().value).toBe("half a thought");
  });

  it("opens its model menu from the keyboard and sets the chosen model", async () => {
    const { actions } = await body();
    await press(find('button[aria-label^="Model: "]')!, "ArrowDown");
    const choices = all('[role="menuitemradio"]', document);
    expect(choices.map((choice) => choice.textContent)).toEqual(MODEL_CHOICES.map((choice) => choice.modelLabel));
    await click(choices[1]);
    expect(actions.setModel).toHaveBeenCalledExactlyOnceWith(MODEL_CHOICES[1].model);
  });
});

describe("an archived chat", () => {
  it("shows its conversation, says Archived, and one press takes it out: nothing can be written to it", async () => {
    const { actions } = await body({ archived: true, approvals: [], queued: [] });
    expect(find("[data-chat-archived]")!.textContent).toBe("ArchivedRestore from the archive");
    expect(find("textarea")).toBeNull();
    expect(chatWord(shownOf({ archived: true }))).toEqual({ label: "Archived", tone: "stopped" });
    await click(button("Restore from the archive")!);
    expect(actions.unarchive).toHaveBeenCalledOnce();
  });

  it("is not said of a chat that was deleted, nor while the engine starts", () => {
    expect(chatWord(shownOf({ archived: true, link: { state: "gone" } })).label).toBe("Deleted");
    expect(chatWord(shownOf({ archived: true, link: { state: "connecting" } })).label).not.toBe("Archived");
  });
});

describe("the engine on its way", () => {
  it("says a deleted chat is deleted, as nothing that failed, and offers to close its card alone", async () => {
    const gone = { link: { state: "gone" as const } };
    const { actions } = await body(gone);
    expect(host.textContent).toBe("This chat was deletedClose the card");
    expect(chatWord(shownOf(gone))).toEqual({ label: "Deleted", tone: "stopped" });
    await click(button("Close the card")!);
    expect(actions.close).toHaveBeenCalledOnce();
  });

  const bar = () => find('[role="progressbar"]')!;

  it("shows how much of the download is here", async () => {
    await body({ link: { state: "getting", step: "download", share: 0.25 } });
    expect(bar().getAttribute("aria-valuenow")).toBe("25");
    expect(host.textContent).toContain("25 %");
  });

  it("shows no percent while the size is not known", async () => {
    await body({ link: { state: "getting", step: "download", share: null } });
    expect(bar().hasAttribute("aria-valuenow")).toBe(false);
    expect(host.textContent).not.toContain("%");
  });

  it("says it is checking the engine once it is here", async () => {
    await body({ link: { state: "getting", step: "check", share: 1 } });
    expect(find('[role="status"]')!.textContent).toBe("Checking the engine…");
    expect(bar()).toBeNull();
  });

  it("shows why it did not come, and Try again asks again", async () => {
    const { actions } = await body({ link: { state: "getFailed", reason: "the download stopped half way" } });
    expect(find('[role="alert"]')!.textContent).toContain("Could not get the engine");
    expect(find('[role="alert"]')!.textContent).toContain("the download stopped half way");
    await click(button("Try again")!);
    expect(actions.retry).toHaveBeenCalledOnce();
  });
});

describe("a message that did not reach the engine", () => {
  it("can be sent again or removed, by its id", async () => {
    const { actions } = await body({ rows: [{ kind: "message", id: "m9", entry: { kind: "message", id: "m9", role: "user", text: "Fix the login", streaming: false, pending: true, unsent: true, run: 1, at: 1 } }] });
    await click(button("Send again")!);
    expect(actions.sendAgain).toHaveBeenCalledExactlyOnceWith("m9");
    await click(button("Remove")!);
    expect(actions.discard).toHaveBeenCalledExactlyOnceWith("m9");
  });
});

describe("the Latest button", () => {
  it("shows once the reader scrolls up, and takes them back to the bottom", async () => {
    await body({ rows: [work(six.slice(0, 1))] });
    const log = find('[role="log"]')!;
    let top = 900;
    Object.defineProperties(log, {
      scrollHeight: { configurable: true, get: () => 1000 },
      clientHeight: { configurable: true, get: () => 100 },
      scrollTop: { configurable: true, get: () => top, set: (value: number) => void (top = value) },
    });
    await act(async () => void log.dispatchEvent(new Event("scroll")));
    expect(button("Latest")).toBeUndefined();
    top = 100;
    await act(async () => void log.dispatchEvent(new Event("scroll")));
    await click(button("Latest")!);
    expect(top).toBe(1000);
    expect(button("Latest")).toBeUndefined();
  });
});

describe("an empty chat", () => {
  it("whose goal is asked for elsewhere has its choices and no field, until something is said or written", async () => {
    const draw2 = (extra: Partial<ChatShown>) => <ChatBody shown={shownOf(extra)} actions={actionsOf()} fieldFolded />;
    await draw(draw2({}));
    expect(find("textarea")).toBeNull();
    expect(host.textContent).not.toContain("Ask for anything");
    expect(all("button").filter((b) => b.getAttribute("aria-label")?.startsWith("Model"))).toHaveLength(1);
    expect(find('button[aria-label="Send"]')).toBeNull();
    await act(async () => root!.render(draw2({ draft: "typed before" })));
    expect(field()).not.toBeNull();
  });

  it("says what it does unasked as its mode does, never that it asks first in auto", async () => {
    const { show } = await body({ mode: "auto", threadMode: "auto" });
    expect(host.textContent).toContain("runs commands and changes files without asking");
    expect(host.textContent).not.toContain("asks before it changes anything");
    await show({ mode: "asks", threadMode: "asks" });
    expect(host.textContent).toContain("asks before it changes anything");
    await show({ mode: "edits", threadMode: "edits" });
    expect(host.textContent).toContain("changes files without asking, and asks before each command");
    await show({ mode: "plan", threadMode: "plan" });
    expect(host.textContent).toContain("it changes nothing");
  });
});
