// @vitest-environment happy-dom
import type { Read } from "@/engine/code/calls";
import type { RestoreList } from "@/engine/code/restore";
import type { ChatActions } from "./shown";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FeedRow } from "@/engine/feed";
import type { Question } from "@/engine/requests";
import type { SecretRequest } from "@/engine/secretRequest";
import { markHanded } from "@/engine/together/handed";
import { setAnswerHold } from "@/lib/answerHold";
import { ChatBody } from "./ChatBody";
import type { ChatShown } from "./shown";
import { actionsOf, shownOf } from "./testShape";
import { shownApproval } from "./useChatShown";

// What a press does, not when it counts: that is unreadAnswers.test.tsx's.
setAnswerHold(0);

vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLDivElement;

async function body(extra: Partial<ChatShown>, over: Partial<ChatActions> = {}) {
  const actions = { ...actionsOf(), ...over };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<ChatBody shown={shownOf(extra)} actions={actions} />));
  return actions;
}

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

const all = <T extends Element>(selector: string) => [...host.querySelectorAll<T>(selector)];
const button = (text: string) => all<HTMLButtonElement>("button").find((each) => each.textContent?.trim() === text || each.getAttribute("aria-label") === text)!;
const click = (target: HTMLElement) => act(async () => target.click());
const type = (target: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(target, value);
    target.dispatchEvent(new Event("input", { bubbles: true }));
  });

const approval = { id: "a1", kind: "command", text: "pnpm test", cut: false, hidden: [] };
const question = (more: Partial<Question["questions"][number]> = {}): Question => ({
  requestId: "q1",
  threadId: "t1",
  viaMessage: false,
  questions: [{ id: "where", header: "", question: "Where should a signed-out person land?", options: [{ label: "The page they asked for", value: "page" }, { label: "The home page", value: "home" }], ...more }],
});
const secret = (more: Partial<SecretRequest> = {}): SecretRequest => ({ id: "s1", label: "Staging token", reason: "To call the staging server", status: "pending", ...more });

describe("leave the agent asks for", () => {
  it("can be given for the rest of the chat", async () => {
    const actions = await body({ approvals: [approval] });
    await click(button("Allow for this chat"));
    expect(actions.answer).toHaveBeenCalledWith("a1", "acceptForSession");
  });

  it("says why it is asked, when the engine says", async () => {
    await body({ approvals: [{ ...approval, reason: "To see that the fix holds" }] });
    expect(host.querySelector("[data-approval-reason]")?.textContent).toBe("Why: To see that the fix holds");
  });

  it("is asked every time when dummyPlane's guard asks, with the guard's reason", async () => {
    const actions = await body({ approvals: [{ ...approval, reason: "Deletes a folder outside this chat's", guarded: true }] });
    expect(host.querySelector("[data-approval-reason]")?.textContent).toBe("Deletes a folder outside this chat's");
    // The easy answer is No: Deny is the filled one, where Allow stands otherwise.
    expect(all("[data-ask] button").map((each) => [each.textContent, each.getAttribute("data-variant")])).toEqual([["Allow", "outline"], ["Deny", "default"]]);
    // Enter never allows it: the browser's own press on the button is stopped.
    const enter = (on: HTMLElement) => !on.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect([enter(button("Allow")), enter(button("Deny"))]).toEqual([true, false]);
    await click(button("Allow"));
    expect(actions.answer).toHaveBeenCalledExactlyOnceWith("a1", "accept");
  });

  it("lists the folders the guard asks about, its words before and after them as sentences", async () => {
    const reason = "It asks before a delete: this one removes 2 paths, where others work:\n- D:/work/a\n- D:/work/b, its history\nThe user approves it only if that is meant to go.";
    await body({ approvals: [{ ...approval, reason, guarded: true }] });
    expect(all("[data-approval-reason] > *").map((each) => each.tagName)).toEqual(["P", "UL", "P"]);
    expect(all("[data-approval-reason] li").map((each) => each.textContent)).toEqual(["D:/work/a", "D:/work/b, its history"]);
    // An agent's own reason is not the guard's: it draws no list of its own.
    await act(async () => root!.render(<ChatBody shown={shownOf({ approvals: [{ ...approval, reason }] })} actions={actionsOf()} />));
    expect(all("[data-approval-reason] li")).toEqual([]);
  });

  it("makes No the easy answer too when the request's end is nowhere to read, and says so", async () => {
    await body({ approvals: [{ ...approval, endMissing: true }] });
    expect(all("[data-ask] button").map((each) => [each.textContent, each.getAttribute("data-variant")])).toEqual([["Allow", "outline"], ["Deny", "default"]]);
    expect(host.querySelector("[data-ask]")?.textContent).toContain("Its end is missing");
    expect(host.querySelector("[data-ask]")?.textContent).not.toContain("middle");
  });

  it("names the hidden characters of the reason, as of the request", () => {
    const asked = { requestId: "a1", threadId: "t", requestKind: "command", supportsFeedback: false, prompt: "rm\u202e old", reason: "Clears\u200b a folder", guarded: true as const };
    expect(shownApproval(asked)).toMatchObject({ text: "rm⟨U+202E⟩ old", reason: "Clears⟨U+200B⟩ a folder", hidden: ["U+202E", "U+200B"], guarded: true });
    expect(shownApproval({ ...asked, reason: undefined, guarded: undefined })).not.toHaveProperty("reason");
    expect(shownApproval({ ...asked, guarded: undefined, cut: true })).toMatchObject({ cut: false, endMissing: true });
  });

  it("says that a message sent now denies it, once there is one to send", async () => {
    await body({ approvals: [approval] });
    expect(host.textContent).not.toContain("denies the request");
    await act(async () => root!.render(<ChatBody shown={shownOf({ approvals: [approval], draft: "Do it another way" })} actions={actionsOf()} />));
    expect(host.textContent).toContain("Sending this denies the request above");
  });

  it("is asked first, questions and secrets counted behind it", async () => {
    await body({ approvals: [approval], questions: [question()], secrets: [secret()] });
    expect(all("[data-ask]").map((card) => card.getAttribute("data-ask"))).toEqual(["command"]);
    expect(host.textContent).toContain("2 more requests wait");
  });
});

describe("a question the agent asks", () => {
  it("is answered with the choice picked, and not before one is", async () => {
    const actions = await body({ questions: [question()] });
    expect(host.textContent).toContain("Where should a signed-out person land?");
    expect(button("Answer").disabled).toBe(true);
    // Drawn with the app's tokens, never the system's grey disc.
    expect(all<HTMLInputElement>('input[type="radio"]').every((each) => each.classList.contains("appearance-none"))).toBe(true);
    await click(all<HTMLInputElement>('input[type="radio"]')[1]);
    await click(button("Answer"));
    expect(actions.answerQuestion).toHaveBeenCalledWith("q1", { where: "home" });
    expect(button("Answer").disabled).toBe(true);
  });

  it("gives way in a short card, so that its buttons stay; an approval keeps its height", async () => {
    await body({ questions: [question()] });
    const card = () => host.querySelector("[data-ask]")!.classList;
    expect([card().contains("shrink-0"), card().contains("min-h-36")]).toEqual([false, true]);
    expect(host.querySelector("[data-ask] form")!.classList.contains("min-h-0")).toBe(true);
    await act(async () => root!.render(<ChatBody shown={shownOf({ approvals: [approval] })} actions={actionsOf()} />));
    expect(card().contains("shrink-0")).toBe(true);
  });

  it("takes the person's own words in place of a choice", async () => {
    const actions = await body({ questions: [question()] });
    await click(all<HTMLInputElement>('input[type="radio"]')[0]);
    await type(all<HTMLInputElement>('input[aria-label="Something else"]')[0], "Ask them each time");
    expect(all<HTMLInputElement>('input[type="radio"]').some((each) => each.checked)).toBe(false);
    await click(button("Answer"));
    expect(actions.answerQuestion).toHaveBeenCalledWith("q1", { where: "Ask them each time" });
  });

  it("offers no words of one's own when it takes none, and several choices when it takes several", async () => {
    const actions = await body({ questions: [question({ allowCustomAnswer: false, multiSelect: true })] });
    expect(all('input[aria-label="Something else"]')).toHaveLength(0);
    for (const each of all<HTMLInputElement>('input[type="checkbox"]')) await click(each);
    await click(button("Answer"));
    expect(actions.answerQuestion).toHaveBeenCalledWith("q1", { where: ["page", "home"] });
  });

  it("is not answered by picking none where several may be picked", async () => {
    const two = { ...question(), questions: [...question().questions, { ...question().questions[0], id: "ways", multiSelect: true }] };
    const actions = await body({ questions: [two] });
    await click(all<HTMLInputElement>('input[type="radio"]')[0]);
    await click(button("Next"));
    expect(button("Answer").disabled).toBe(true);
    await click(all<HTMLInputElement>('input[type="checkbox"]')[0]);
    await click(button("Answer"));
    expect(actions.answerQuestion).toHaveBeenCalledExactlyOnceWith("q1", { where: "page", ways: ["page"] });
  });

  it("asks several one at a time, each whole, with the way back, and answers them together", async () => {
    const two = { ...question(), questions: [...question().questions, { ...question().questions[0], id: "when", header: "When", question: "And when?" }] };
    const actions = await body({ questions: [two] });
    expect(host.textContent).toContain("Question 1 of 2");
    expect(host.textContent).not.toContain("And when?");
    expect(button("Next").disabled).toBe(true);
    await click(all<HTMLInputElement>('input[type="radio"]')[0]);
    await click(button("Next"));
    expect(host.textContent).toContain("And when?");
    expect(actions.answerQuestion).not.toHaveBeenCalled();
    await click(button("Back"));
    expect(all<HTMLInputElement>('input[type="radio"]')[0].checked).toBe(true);
    await click(button("Next"));
    await click(all<HTMLInputElement>('input[type="radio"]')[1]);
    await click(button("Answer"));
    expect(actions.answerQuestion).toHaveBeenCalledExactlyOnceWith("q1", { where: "page", when: "home" });
  });

  it("lets several go with one press", async () => {
    const two = { ...question(), questions: [...question().questions, { ...question().questions[0], id: "when" }] };
    const actions = await body({ questions: [two] });
    await click(button("Skip all"));
    expect(actions.dismissQuestion).toHaveBeenCalledExactlyOnceWith(two);
  });

  it("can be skipped, and opens again when the answer did not reach the engine", async () => {
    const actions = await body({ questions: [question()] }, { dismissQuestion: vi.fn(() => Promise.resolve(false)) });
    await click(button("Skip"));
    expect(actions.dismissQuestion).toHaveBeenCalledWith(question());
    expect(button("Skip").disabled).toBe(false);
  });
});

describe("a secret the agent asks for", () => {
  it("is typed masked, sent once, and said to stay out of the chat", async () => {
    const actions = await body({ secrets: [secret()] });
    const field = all<HTMLInputElement>('form input[type="password"]')[0];
    expect(host.textContent).toContain("never shown in the chat or to the agent");
    expect(button("Save").disabled).toBe(true);
    await type(field, "abc123");
    await click(button("Save"));
    expect(actions.sendSecret).toHaveBeenCalledExactlyOnceWith("s1", { type: "save", secret: "abc123" });
    expect(actions.setDraft).not.toHaveBeenCalled();
    expect(button("Save").disabled).toBe(true);
  });

  it("does not claim to be hidden when the agent's commands can read it", async () => {
    await body({ secrets: [secret({ delivery: "file" })] });
    expect(host.textContent).toContain("The commands the agent runs can read it");
    expect(host.textContent).not.toContain("never shown");
  });

  it("opens again after a failure, with nothing of what was typed in its words", async () => {
    await body({ secrets: [secret()] }, { sendSecret: vi.fn(() => Promise.reject(new Error("bad value abc123"))) });
    await type(all<HTMLInputElement>('form input[type="password"]')[0], "abc123");
    await click(button("Save"));
    expect(host.querySelector('[role="alert"]')!.textContent).toBe("It could not be saved. Try again");
    expect(host.textContent).not.toContain("abc123");
    expect(button("Save").disabled).toBe(false);
  });

  it("asks each of its fields, those that are no secret shown as typed", async () => {
    const actions = await body({ secrets: [secret({ fields: [{ name: "user", label: "Email", secret: false }, { name: "pass", label: "Password" }] })] });
    const [user, pass] = all<HTMLInputElement>("form input");
    expect([user.type, pass.type]).toEqual(["text", "password"]);
    await type(user, "storm@example.com");
    expect(button("Save").disabled).toBe(true);
    await type(pass, "pw");
    await click(button("Save"));
    expect(actions.sendSecret).toHaveBeenCalledWith("s1", { type: "save", values: { user: "storm@example.com", pass: "pw" } });
  });

  it("can be declined", async () => {
    const actions = await body({ secrets: [secret()] });
    await click(button("Decline"));
    expect(actions.sendSecret).toHaveBeenCalledWith("s1", { type: "decline" });
  });
});

describe("going back to a message", () => {
  const rows: ChatShown["rows"] = [{ kind: "message", id: "m1", entry: { kind: "message", id: "m1", role: "user", text: "Fix the login", streaming: false, run: 1, at: 1 } }];

  it("says what is lost and what stays before it does it", async () => {
    const actions = await body({ rows, canGoBack: (id) => id === "m1" });
    await click(button("Go back to before this message"));
    expect(host.querySelector("[data-chat-back]")!.textContent).toContain("The files stay as they are.");
    expect(button("Put the files back too")).toBeUndefined();
    expect(actions.goBack).not.toHaveBeenCalled();
    await click(button("Go back, keep the files"));
    expect(actions.goBack).toHaveBeenCalledExactlyOnceWith("m1", expect.any(String), false);
  });

  it("puts the files back only once the person has seen which would be deleted", async () => {
    let answer!: (read: Read<RestoreList>) => void;
    const read = () => new Promise<Read<RestoreList>>((resolve) => (answer = resolve));
    const actions = await body({ rows, canGoBack: () => true }, { filesBack: () => read });
    await click(button("Go back to before this message"));
    expect(button("Put the files back too")).toBeUndefined();
    await act(async () => answer({ ok: true, value: { changed: [], deleted: [...["a", "b", "c", "d", "e", "f"].map((name) => ({ path: `src/${name}.ts`, sure: true })), { path: "notes.txt", sure: false }], complete: false } }));
    expect(host.querySelector("[data-chat-back]")!.textContent).toContain("deletes files made since");
    const files = host.querySelector("[data-back-files]")!;
    expect(files.textContent).toContain("Deletes 6 files:");
    // What no turn made may have been there all along: it is not counted with what goes.
    expect([...files.querySelectorAll("ul")].map((list) => [...list.querySelectorAll("li")].map((li) => li.textContent))).toEqual([["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts", "src/e.ts"], ["notes.txt"]]);
    expect(files.textContent).toContain("May also delete:");
    expect(files.textContent).toContain("and 1 more");
    expect(files.textContent).toContain("There may be more than these");
    await click(button("Put the files back too"));
    expect(actions.goBack).toHaveBeenCalledExactlyOnceWith("m1", expect.any(String), true);
  });

  it("does not offer the files where the engine would refuse, and says why", async () => {
    await body({ rows, canGoBack: () => true }, { filesBack: () => async () => ({ ok: false, message: "", reason: "shared" }) });
    await click(button("Go back to before this message"));
    expect(host.querySelector("[data-chat-back]")!.textContent).toContain("The files stay as they are. Another chat works in a folder around this one.");
    expect(button("Put the files back too")).toBeUndefined();
    expect(host.querySelector("[data-back-files]")).toBeNull();
  });

  it("leaves the files alone where what would change cannot be read", async () => {
    const actions = await body({ rows, canGoBack: () => true }, { filesBack: () => async () => ({ ok: false, message: "the engine is away" }) });
    await click(button("Go back to before this message"));
    expect(host.querySelector("[data-back-files]")!.textContent).toContain("the files cannot be put back");
    expect(host.querySelector("[data-chat-back]")!.textContent).toContain("The files stay as they are.");
    expect(button("Put the files back too")).toBeUndefined();
    await click(button("Go back, keep the files"));
    expect(actions.goBack).toHaveBeenCalledExactlyOnceWith("m1", expect.any(String), false);
  });

  it("gives back the person's words as they are shown, without dummyPlane's note before them", async () => {
    const text = "[dummyPlane] Your last turn was stopped by dummyPlane, not by the user.\n\nGo on";
    markHanded(text, "note");
    const actions = await body({ rows: [{ kind: "message", id: "n", entry: { kind: "message", id: "n", role: "user", text, streaming: false, run: 1, at: 1 } }], canGoBack: () => true });
    await click(button("Go back to before this message"));
    await click(button("Go back, keep the files"));
    expect(actions.goBack).toHaveBeenCalledExactlyOnceWith("n", "Go on", false);
  });

  it("is not offered on what the person did not write: a notice of dummyPlane's, another agent's message", async () => {
    const line = (id: string, text: string): FeedRow => ({ kind: "message", id, entry: { kind: "message", id, role: "user", text, by: "agent", streaming: false, run: 1, at: 1 } });
    await body({ rows: [line("a", "[dummyPlane] Wanda is waiting for the user (Has a question)."), line("b", "[dummyPlane] Message from Wanda (a linked agent): Hello")], canGoBack: () => true });
    expect(host.textContent).toContain("Wanda is waiting");
    expect(button("Go back to before this message")).toBeUndefined();
  });

  it("is not offered where the chat cannot, and Cancel does nothing", async () => {
    await body({ rows });
    expect(button("Go back to before this message")).toBeUndefined();
    await act(async () => root!.render(<ChatBody shown={shownOf({ rows, canGoBack: () => true })} actions={actionsOf()} />));
    await click(button("Go back to before this message"));
    await click(button("Cancel"));
    expect(host.querySelector("[data-chat-back]")).toBeNull();
  });
});

describe("files that go with a message", () => {
  const ready = { id: "f1", name: "login.png", state: { status: "ready" as const, uploadedId: "u1" } };
  const send = () => button("Send (Enter)");

  it("can be sent with no words", async () => {
    const actions = await body({ files: [ready] });
    expect(host.textContent).toContain("login.png");
    await click(send());
    expect(actions.send).toHaveBeenCalledTimes(1);
  });

  it("holds the message while one is still on its way, its share said", async () => {
    await body({ draft: "Look at this", files: [ready, { id: "f2", name: "trace.txt", state: { status: "uploading", progress: 0.4 } }] });
    expect(host.querySelector('[data-chat-file="uploading"]')!.textContent).toContain("40 %");
    expect(send().disabled).toBe(true);
  });

  it("says why one failed, and offers to send it again or remove it", async () => {
    const actions = await body({ draft: "Look at this", files: [{ id: "f3", name: "dump.zip", state: { status: "failed", reason: "It is over 50 MB" } }] });
    expect(host.querySelector('[data-chat-file="failed"] [role="alert"]')!.textContent).toBe("It is over 50 MB");
    expect(send().disabled).toBe(true);
    await click(button("Send dump.zip again"));
    expect(actions.retryFile).toHaveBeenCalledWith("f3");
    await click(button("Remove dump.zip"));
    expect(actions.removeFile).toHaveBeenCalledWith("f3");
  });

  it("offers no second try for a file that can never go: an empty one, a picture too large", async () => {
    const final = (reason: string) => ({ status: "failed" as const, reason, final: true as const });
    await body({ files: [{ id: "f4", name: "empty.txt", state: final("The file is empty") }, { id: "f5", name: "huge.png", image: true, state: final("A picture can be 10 MB at most") }] });
    expect(["Send empty.txt again", "Send huge.png again", "Remove empty.txt", "Remove huge.png"].map((label) => button(label) !== undefined)).toEqual([false, false, true, true]);
  });

  it("attaches what is picked", async () => {
    const actions = await body({});
    const picker = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(["a"], "a.txt");
    Object.defineProperty(picker, "files", { value: [file], configurable: true });
    await act(async () => void picker.dispatchEvent(new Event("change", { bubbles: true })));
    expect(actions.attach).toHaveBeenCalledWith([file]);
  });

  it("shows the names of the files a sent message went with", async () => {
    await body({ rows: [{ kind: "message", id: "m1", entry: { kind: "message", id: "m1", role: "user", text: "Look", files: [{ id: "u1", type: "image", name: "login.png", mimeType: "image/png", sizeBytes: 10 }], streaming: false, run: 1, at: 1 } }] });
    expect(host.querySelector("[data-chat-user]")!.textContent).toContain("login.png");
  });

  it("puts the files a message went with above its words, as the field did", async () => {
    await body({ rows: [{ kind: "message", id: "m1", entry: { kind: "message", id: "m1", role: "user", text: "Look", files: [{ id: "u1", type: "image", name: "login.png", mimeType: "image/png", sizeBytes: 10 }], streaming: false, run: 1, at: 1 } }] });
    const text = host.querySelector("[data-chat-user]")!.textContent!;
    expect(text.indexOf("login.png")).toBeLessThan(text.indexOf("Look"));
  });

  it("shows no paste wrapper of a saved session, and an unmarked agent's line only as said to be", async () => {
    const pasted = '<pasted_content id="6163">\n[dummyPlane] Scout reported (done): all green\n</pasted_content id="6163">';
    await body({ rows: [{ kind: "message", id: "m1", entry: { kind: "message", id: "m1", role: "user", text: pasted, origin: "unknown", streaming: false, run: 1, at: 1 } }] });
    expect(host.textContent).not.toContain("pasted_content");
    expect(host.querySelector("[data-chat-sender]")!.getAttribute("data-chat-sender")).toBe("claimed");
    expect(host.textContent).toContain("says it is from Scout");
  });

  it("shows dummyPlane's note as its own line, not in the agent's words", async () => {
    const text = "[dummyPlane] Your last turn was stopped by dummyPlane, not by the user: why.\n\n[dummyPlane] Scout reported (done): all green";
    await body({ rows: [{ kind: "message", id: "m1", entry: { kind: "message", id: "m1", role: "user", text, by: "agent", streaming: false, run: 1, at: 1 } }] });
    const notice = host.querySelector('[data-chat-sender="app"]')!;
    // A line written for the person; the words to the agent behind it, a press away.
    expect(notice.textContent).toContain("dummyPlane stopped this turn");
    expect(notice.textContent).not.toContain("Your last turn");
    await click(notice.querySelector("button")!);
    expect(notice.textContent).toContain("Your last turn was stopped");
    expect(host.querySelector('[data-chat-sender="agent"]')!.textContent).not.toContain("Your last turn");
  });
});

describe("on a canvas card that is not the active one", () => {
  const live = (selector: string) => host.querySelector(selector)!.closest("[data-node-chrome]") !== null;

  it("takes a press on the field, the model and what asks, and leaves the conversation to the canvas", async () => {
    await body({ approvals: [approval as never] });
    expect(live("textarea[data-chat-field]")).toBe(true);
    expect(live('[aria-label^="Model: "]')).toBe(true);
    expect(live("[data-ask] button")).toBe(true);
    expect(live('[role="log"]')).toBe(false);
  });
});
