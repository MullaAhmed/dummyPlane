/*
 * Cases ported from upstream v0.1.16, apps/web/src/components/chat/optimisticUserMessages.test.ts,
 * apps/web/src/components/chat/composerSubmission.test.ts and packages/client-runtime/src/queuedRunEdit.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { callCut, confirmed, editQueued, notArrived, runsChanged, saveEnded, send, sendAgain, snapshotCame, startSave, type MessageIds, type Sending } from "../sentMessages";

const ids = (n: number): MessageIds => ({ messageId: `message-${n}`, commandId: `command-${n}` });
const typing = (text: string, sent: Sending["sent"] = []): Sending => ({ field: { text }, sent });
/** The person types over what the field holds. */
const retyped = (state: Sending, text: string): Sending => ({ ...state, field: { ...state.field, text } });
/** `text` typed and sent as message `n`. */
const sentAs = (n: number, text: string, before: readonly Sending["sent"][number][] = []) => send(typing(text, before), ids(n)).state;
const shown = (state: Sending) => state.sent.map((message) => message.text);

describe("a message on its way to the engine", () => {
  it("is shown the moment it is sent, and the field empties", () => {
    const { state, message } = send(typing("add a test"), ids(1));
    expect(message).toMatchObject({ ...ids(1), text: "add a test" });
    expect(state.field.text).toBe("");
    expect(state.sent).toEqual([expect.objectContaining({ ...ids(1), state: "sending" })]);
  });

  it("is sent once however often Send is pressed", () => {
    const first = send(typing("add a test"), ids(1));
    const second = send(first.state, ids(2));
    expect(second.message).toBeNull();
    expect(shown(second.state)).toEqual(["add a test"]);
    expect(send(typing("  \n "), ids(3)).message).toBeNull();
  });

  it("is drawn here no more once the engine's copy arrives, even if a later snapshot lacks it", () => {
    const two = sentAs(2, "second", sentAs(1, "first").sent);
    const arrived = confirmed(two, ["message-1", "an-older-one"]);
    expect(shown(arrived)).toEqual(["second"]);
    // A rewind or a cancelled queued run removes the engine's copy: that is not a message to offer again.
    const later = snapshotCame(arrived, []);
    expect(shown(later)).toEqual(["second"]);
    expect(later.field.text).toBe("");
  });

  it("comes back to the empty field when it did not arrive", () => {
    const state = notArrived(sentAs(1, "add a test"), "message-1");
    expect(state.field.text).toBe("add a test");
    expect(state.sent).toEqual([]);
  });

  it("does not write over something new in the field: it stays in the chat as not sent", () => {
    const sending = sentAs(2, "second", sentAs(1, "first").sent);
    const state = notArrived(retyped(sending, "half a thought"), "message-1");
    expect(state.field.text).toBe("half a thought");
    expect(state.sent.map((message) => [message.text, message.state])).toEqual([
      ["first", "failed"],
      ["second", "sending"],
    ]);
  });

  it("leaves the field if it arrived after all, so it is not sent twice", () => {
    const back = notArrived(sentAs(1, "add a test"), "message-1");
    expect(confirmed(back, ["message-1"]).field.text).toBe("");
    expect(confirmed(retyped(back, "add two tests"), ["message-1"]).field.text).toBe("add two tests");
    // Nor is it shown twice: the copy that read as not sent goes.
    const busy = notArrived(retyped(sentAs(1, "add a test"), "half a thought"), "message-1");
    expect(confirmed(busy, ["message-1"]).sent).toEqual([]);
  });

  it("cut by a lost connection is settled by the next snapshot: arrived if it holds it, offered again if not", () => {
    const cut = callCut(sentAs(1, "add a test"), "message-1");
    // Until the snapshot nobody knows: it stays in the chat and the field is left alone.
    expect(cut.field.text).toBe("");
    expect(cut.sent).toEqual([expect.objectContaining({ messageId: "message-1", state: "cut" })]);

    const held = snapshotCame(cut, ["message-1"]);
    expect(held.sent).toEqual([]);
    expect(held.field.text).toBe("");

    const lost = snapshotCame(cut, []);
    expect(lost.field.text).toBe("add a test");
    expect(lost.sent).toEqual([]);

    // A call still under way has its own answer to come: a snapshot without it says nothing yet.
    const under = sentAs(2, "still going");
    expect(snapshotCame(under, []).sent).toEqual(under.sent);
  });

  it("sent again keeps its command id and message id, from the field or from the chat", () => {
    const fromField = send(notArrived(sentAs(1, "add a test"), "message-1"), ids(2));
    expect(fromField.message).toMatchObject(ids(1));
    // The same after a cut call that the snapshot showed had not arrived.
    const lost = snapshotCame(callCut(sentAs(1, "add a test"), "message-1"), []);
    expect(send(lost, ids(2)).message).toMatchObject(ids(1));

    const busy = notArrived(retyped(sentAs(1, "add a test"), "something else"), "message-1");
    const fromChat = sendAgain(busy, "message-1");
    expect(fromChat.message).toMatchObject({ ...ids(1), text: "add a test" });
    expect(fromChat.state.field.text).toBe("something else");
    expect(shown(fromChat.state)).toEqual(["add a test"]);
    // Pressed again while it is on its way, nothing more goes out.
    expect(sendAgain(fromChat.state, "message-1").message).toBeNull();
  });

  it("changed before it is sent again is a new message, so the engine does not take it for the old one", () => {
    const back = notArrived(sentAs(1, "add a test"), "message-1");
    const { message } = send(retyped(back, "add two tests"), ids(2));
    expect(message).toMatchObject({ ...ids(2), text: "add two tests" });
  });
});

describe("editing a queued message", () => {
  const queued = [{ id: "run-2", status: "queued" }];
  const started = [{ id: "run-2", status: "running" }];
  const editing = (text?: string) => {
    const edit = editQueued({ messageId: "message-2", runId: "run-2", text: "queued words" });
    return text === undefined ? edit : { ...edit, text };
  };

  it("stays open while the message waits, then moves a changed text to the empty field", () => {
    const edit = editing("better words");
    for (const runs of [null, queued]) expect(runsChanged(edit, runs, "")).toEqual({ edit, field: "", aside: null });
    for (const runs of [started, []]) expect(runsChanged(edit, runs, "")).toEqual({ edit: null, field: "better words", aside: null });
    expect(runsChanged(editing(), started, "")).toEqual({ edit: null, field: "", aside: null });
  });

  it("does not write over the field when the turn starts: the changed text is handed back to be put aside", () => {
    expect(runsChanged(editing("better words"), started, "half a thought")).toEqual({ edit: null, field: "half a thought", aside: "better words" });
  });

  it("saves once at a time, and keeps the text of a save that failed", () => {
    const saving = startSave(editing("better words"));
    if (!saving) throw new Error("the first save was refused");
    expect(startSave(saving)).toBeNull();
    // The turn starts while the save is under way: the save's answer decides.
    expect(runsChanged(saving, started, "")).toEqual({ edit: saving, field: "", aside: null });
    expect(saveEnded(saving, false, started, "")).toEqual({ edit: null, field: "better words", aside: null });
    expect(saveEnded(saving, false, queued, "").edit).toMatchObject({ text: "better words", saving: false });
    expect(saveEnded(saving, true, queued, "")).toEqual({ edit: null, field: "", aside: null });
  });
});
