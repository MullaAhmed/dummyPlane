import { beforeEach, describe, expect, it, vi } from "vitest";

const toasts = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("@/lib/errorToast", () => ({ toastError: toasts.error }));
import type { FieldStorage } from "./keptFields";
import type { SentFile, SentMessage } from "./sentMessages";

/** One run of the app: fresh stores, and what the run before it kept. `cards`: those the database still has. */
async function start(storage: FieldStorage, cards?: (ids: string[]) => Promise<string[]>) {
  vi.resetModules();
  const kept = await import("./keptFields");
  const store = await import("./chatStore");
  const files = await import("./chatFiles");
  const sending = await import("./sentMessages");
  kept.keepFields(storage, cards);
  const chat = () => store.chatStore.getState();
  return {
    chat,
    files,
    /** What the engine's snapshot does: it holds these messages, and no other. */
    snapshot: (id: string, holds: string[]) => chat().setSending(id, sending.snapshotCame(store.sendingOf(id), holds)),
    field: (id: string) => chat().drafts[id] ?? "",
    attached: (id: string) => (chat().files[id] ?? []).map((file) => `${file.name} ${file.state.status}`),
    unsent: (id: string) => store.chatOf(id).entries.filter((entry) => entry.kind === "message" && entry.unsent).map((entry) => entry.id),
  };
}

let memory: Map<string, string>;
const storage: FieldStorage = {
  getItem: (key) => memory.get(key) ?? null,
  setItem: (key, value) => void memory.set(key, value),
  removeItem: (key) => void memory.delete(key),
};

const plan: SentFile = { type: "file", id: "up-1", name: "plan.md", mimeType: "text/markdown", sizeBytes: 12 };
const onItsWay: SentMessage = { messageId: "m1", commandId: "c1", text: "Do the thing", files: [plan], state: "sending" };

beforeEach(() => {
  memory = new Map();
  toasts.error.mockReset();
});

describe("what was being written when the app ended", () => {
  it("is said on screen, once, when it can no longer be kept", async () => {
    let full = true;
    const tight: FieldStorage = { ...storage, setItem: (key, value) => (full ? raise() : storage.setItem(key, value)) };
    const raise = () => {
      throw new Error("The quota has been exceeded.");
    };
    const run = await start(tight);
    run.chat().setDraft("n1", "a very long paste");
    run.chat().setDraft("n2", "and more");
    expect(toasts.error).toHaveBeenCalledExactlyOnceWith("What you type in chats is no longer kept", expect.objectContaining({ next: expect.stringContaining("closing the app now would lose it") }));
    // Kept again, then not: that is news.
    full = false;
    run.chat().setDraft("n1", "short");
    full = true;
    run.chat().setDraft("n1", "a very long paste again");
    expect(toasts.error).toHaveBeenCalledTimes(2);
  });

  it("goes with a card the database no longer has: no Undo brings that one back", async () => {
    const first = await start(storage);
    first.chat().setDraft("closed", "of a card that was closed");
    first.chat().setDraft("open", "of one still there");

    const next = await start(storage, () => Promise.resolve(["open"]));
    await vi.waitFor(() => expect(next.chat().drafts).toEqual({ open: "of one still there" }));
    expect([...memory.values()].join()).not.toContain("closed");
  });

  it("comes back: the words, the files already up, and by name the one still going up", async () => {
    const first = await start(storage);
    first.chat().setDraft("n1", "half a sentence");
    first.files.giveBackFiles("n1", [plan]);
    first.chat().setFiles("n1", [...first.chat().files.n1!, { id: "local", name: "big.log", state: { status: "uploading", progress: 0.4 } }]);

    const next = await start(storage);
    expect(next.field("n1")).toBe("half a sentence");
    expect(next.attached("n1")).toEqual(["plan.md ready", "big.log failed"]);
    expect(next.files.filesToSend("n1")).toBeNull();
    next.files.retryFile("n1", next.chat().files.n1![1]!.id);
    expect(next.attached("n1")[1]).toBe("big.log failed");
    next.files.removeFile("n1", next.chat().files.n1![1]!.id);
    expect(next.files.filesToSend("n1")).toEqual([plan]);
  });

  it("keeps each picture at its place, so the words still name the right one", async () => {
    const first = await start(storage);
    const shot = { ...plan, id: "u9", name: "two.png", type: "image" as const };
    first.files.giveBackFiles("n1", [shot]);
    first.chat().setFiles("n1", [{ id: "local", name: "one.png", image: true, state: { status: "uploading", progress: 0.4 } }, ...first.chat().files.n1!]);
    first.chat().setDraft("n1", "Not [Image 1] but [Image 2]");

    const next = await start(storage);
    expect(next.attached("n1")).toEqual(["one.png failed", "two.png ready"]);
    next.files.removeFile("n1", next.chat().files.n1![0]!.id);
    expect(next.field("n1")).toBe("Not but [Image 1]");
  });

  it("gives a message that never arrived back to the field with its files, under the same ids", async () => {
    const first = await start(storage);
    first.chat().setSending("n1", { field: { text: "" }, sent: [onItsWay] });

    const next = await start(storage);
    expect(next.field("n1")).toBe("");
    next.snapshot("n1", []);
    expect(next.field("n1")).toBe("Do the thing");
    expect(next.attached("n1")).toEqual(["plan.md ready"]);
    expect(next.chat().outbox.n1!.returned).toMatchObject({ messageId: "m1", commandId: "c1" });
  });

  it("drops one the engine turns out to have, so it is not sent again", async () => {
    const first = await start(storage);
    first.chat().setSending("n1", { field: { text: "" }, sent: [onItsWay] });

    const next = await start(storage);
    next.snapshot("n1", ["m1"]);
    expect([next.field("n1"), next.attached("n1"), next.chat().outbox.n1]).toEqual(["", [], undefined]);
    expect((await start(storage)).chat().outbox).toEqual({});
  });

  it("shows one that never arrived as not sent when something else is being written", async () => {
    const first = await start(storage);
    first.chat().setSending("n1", { field: { text: "the next one" }, sent: [onItsWay] });

    const next = await start(storage);
    next.snapshot("n1", []);
    expect(next.field("n1")).toBe("the next one");
    expect(next.unsent("n1")).toEqual(["m1"]);
    // Still there after another restart, without asking the engine again.
    expect((await start(storage)).unsent("n1")).toEqual(["m1"]);
  });

  it("keeps nothing of a closed chat, and goes on when nothing can be kept", async () => {
    const first = await start(storage);
    first.chat().setDraft("n1", "words");
    first.chat().drop("n1");
    expect(memory.size).toBe(0);
    const full: FieldStorage = { getItem: () => "{ not json", setItem: () => { throw new Error("full"); }, removeItem: () => {} };
    const broken = await start(full);
    broken.chat().setDraft("n1", "still typed");
    expect(broken.field("n1")).toBe("still typed");
  });
});

describe("a message that waited for the engine when the app ended", () => {
  const waited: SentMessage = { messageId: "m1", commandId: "c1", text: "Do the thing", files: [{ ...plan, id: "local-1", here: true }], state: "waiting" };

  it("is back in the field, not sent by itself, its file said not to be kept", async () => {
    const first = await start(storage);
    first.chat().setSending("n1", { field: { text: "" }, sent: [waited] });
    const next = await start(storage);
    expect(next.field("n1")).toBe("Do the thing");
    expect(next.chat().outbox.n1?.sent ?? []).toEqual([]);
    expect(next.attached("n1")).toEqual(["plan.md failed"]);
  });

  it("stays in the chat as not sent when something else was being written", async () => {
    const first = await start(storage);
    first.chat().setSending("n1", { field: { text: "half a sentence" }, sent: [{ ...waited, files: undefined }] });
    const next = await start(storage);
    expect(next.field("n1")).toBe("half a sentence");
    expect(next.unsent("n1")).toEqual(["m1"]);
  });
});
