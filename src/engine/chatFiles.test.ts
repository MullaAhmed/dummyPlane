// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { attachFile, attachPicked, beginEdit, editOf, endEdit, filesToSend, removeEditFile, removeFile, retryFile } from "./chatFiles";
import { closeChat, forgetWritten, openChat, sendAgain, sendDraft } from "./chatSession";
import { chatOf, chatStore } from "./chatStore";
import { EngineCallError } from "./connection";
import { FakeConnection } from "./ported/fakeConnection";
import { superviseEngine, type EngineSupervisor } from "./supervisor";

vi.mock("@excalidraw/excalidraw", () => ({}));
const mocks = vi.hoisted(() => ({ link: null as unknown, uploads: [] as { url: string; file: File; progress: (share: number) => void; done: () => void; fail: (words: string) => void; aborted: boolean }[] }));
vi.mock("./link", () => ({
  get engineLink() {
    return mocks.link;
  },
}));
vi.mock("./engine", () => ({ ensureKit: () => Promise.resolve(), ensureProject: () => Promise.resolve("project-1"), modelSelection: (model: string) => ({ instanceId: "claudeAgent", model }) }));
vi.mock("@/ipc/engine", () => ({ engineBindChat: () => Promise.resolve(), engineUnbindChat: () => Promise.resolve(), engineStart: vi.fn() }));
vi.mock("./upload", () => ({
  uploadBytes: (url: string, file: File, progress: (share: number) => void, signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      const upload = { url, file, progress, done: resolve, fail: (words: string) => reject(new Error(words)), aborted: false };
      signal.addEventListener("abort", () => {
        upload.aborted = true;
        reject(new Error("aborted"));
      });
      mocks.uploads.push(upload);
    }),
}));

const PAYLOAD = { agent: "claude", cwd: "C:/Work/example-project", engine: { threadId: "t1", model: "claude-sonnet-5-6" } } as unknown as TerminalPayload;
const picture = (name = "shot.png") => new File(["12345"], name, { type: "image/png" });

let connection: FakeConnection & { url?: string };
let call: MockInstance<FakeConnection["call"]>;
const files = () => chatStore.getState().files.n1 ?? [];
const dispatched = () => (call.mock.calls as unknown as [string, Record<string, unknown>][]).filter(([tag]) => tag === "orchestration.dispatchCommand").map(([, payload]) => payload);
const asked = () => (call.mock.calls as unknown as [string, Record<string, unknown>][]).filter(([tag]) => tag.startsWith("attachments.")).map(([tag, payload]) => [tag, payload]);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function uploaded(file = picture()) {
  const before = mocks.uploads.length;
  const id = attachFile("n1", file);
  await vi.waitFor(() => expect(mocks.uploads).toHaveLength(before + 1));
  mocks.uploads[before].done();
  await vi.waitFor(() => expect(files().find((one) => one.id === id)?.state.status).toBe("ready"));
  return id;
}

describe("a waiting message being changed", () => {
  const own = { id: "own-1", type: "image" as const, name: "own.png", mimeType: "image/png", sizeBytes: 5 };
  const added = async () => {
    const before = mocks.uploads.length;
    attachFile(editOf("run-2"), picture());
    await vi.waitFor(() => expect(mocks.uploads).toHaveLength(before + 1));
    mocks.uploads[before].done();
    await vi.waitFor(() => expect(filesToSend(editOf("run-2"))).not.toBeNull());
  };
  const deleted = () => asked().filter(([tag]) => tag === "attachments.delete");

  it("goes with its own files and those added, beside the field's", async () => {
    beginEdit("run-2", "See [Image 1]", [own]);
    await added();
    expect(filesToSend(editOf("run-2"))!.map((file) => file.name)).toEqual(["own.png", "shot.png"]);
    expect(files()).toEqual([]);
    endEdit("run-2", [own], true);
    expect(deleted()).toEqual([]);
  });

  it("dropped, takes what was added out of the engine, and never what the message has", async () => {
    beginEdit("run-2", "See", [own]);
    await added();
    removeEditFile("run-2", "own-1", [own]);
    endEdit("run-2", [own], false);
    expect(deleted()).toEqual([["attachments.delete", { attachmentId: "up-1" }]]);
    expect(filesToSend(editOf("run-2"))).toEqual([]);
  });
});

beforeEach(async () => {
  mocks.uploads = [];
  connection = Object.assign(new FakeConnection(), { url: "http://127.0.0.1:4100" });
  let made = 0;
  call = vi.spyOn(connection, "call").mockImplementation(((tag: string) => Promise.resolve(tag === "attachments.createUploadUrl" ? { attachmentId: `up-${++made}`, relativeUrl: `/api/attachments/upload/t${made}`, expiresAt: 0 } : undefined)) as never);
  mocks.link = superviseEngine({ connect: () => Promise.resolve(connection), probe: () => Promise.resolve(), isBlocked: () => false });
  nodesStore.setState({ nodes: { n1: { workspaceId: "w1", kind: "terminal", payload: PAYLOAD } } });
  openChat("n1", PAYLOAD);
  await vi.waitFor(() => expect(connection.streams).toHaveLength(1));
  connection.streams[0].give({ kind: "snapshot", snapshotSequence: 1, projection: { thread: { id: "t1" } } });
});

afterEach(() => {
  closeChat("n1");
  // A closed card keeps what was written: the next case starts clean.
  forgetWritten("n1");
  (mocks.link as EngineSupervisor).release();
  nodesStore.setState({ nodes: {} });
});

describe("a file attached to a message", () => {
  it("goes up at once, says how far it is, and goes with the message", async () => {
    const id = attachFile("n1", picture());
    await vi.waitFor(() => expect(mocks.uploads).toHaveLength(1));
    expect(asked()).toEqual([["attachments.createUploadUrl", { type: "image", name: "shot.png", mimeType: "image/png", sizeBytes: 5 }]]);
    expect(mocks.uploads[0].url).toBe("http://127.0.0.1:4100/api/attachments/upload/t1");
    mocks.uploads[0].progress(0.5);
    expect(files()).toEqual([{ id, name: "shot.png", image: true, state: { status: "uploading", progress: 0.5 } }]);

    // Not before it is up: nothing is sent, nothing is lost.
    chatStore.getState().setDraft("n1", "Look");
    await expect(sendDraft("n1")).resolves.toBe(false);
    expect(chatStore.getState().drafts.n1).toBe("Look");
    mocks.uploads[0].done();
    await vi.waitFor(() => expect(files()[0].state).toEqual({ status: "ready", uploadedId: "up-1" }));
    await expect(sendDraft("n1")).resolves.toBe(true);
    expect(dispatched()[0]).toMatchObject({ text: "Look", attachments: [{ type: "image", id: "up-1", name: "shot.png", mimeType: "image/png", sizeBytes: 5 }] });
    expect(files()).toEqual([]);
  });

  it("goes with what it is a picture of, as the engine's record of it, when it was picked in the browser", async () => {
    const pick = { id: "p1", label: "button “Buy”", pageUrl: "https://a.test/", pageTitle: null, tag: "button", selector: null, html: "<button>", looks: "", component: null, file: null, line: null };
    chatStore.getState().setDraft("n1", "Fix");
    attachPicked("n1", picture("button.png"), pick);
    await vi.waitFor(() => expect(mocks.uploads).toHaveLength(1));
    // The engine is told of a picture, and of nothing else yet.
    expect(asked()).toEqual([["attachments.createUploadUrl", { type: "image", name: "button.png", mimeType: "image/png", sizeBytes: 5 }]]);
    mocks.uploads[0].done();
    await vi.waitFor(() => expect(files()[0].state.status).toBe("ready"));
    expect(chatStore.getState().drafts.n1).toBe("Fix [Image 1] ");
    await expect(sendDraft("n1")).resolves.toBe(true);
    expect(dispatched()[0]).toMatchObject({
      text: "Fix [button “Buy”](t3-context://v1/preview-annotation/preview-annotation_p1) ",
      attachments: [{ type: "image", id: "up-1", name: "button.png", mimeType: "image/png", sizeBytes: 5 }],
      context: { version: 1, records: [{ kind: "preview-annotation", annotationId: "p1" }, { kind: "image", attachmentId: "up-1" }] },
    });
    expect((dispatched()[0].attachments as object[])[0]).not.toHaveProperty("pick");
    // Its row has the words and the name as the field had them.
    expect(chatOf("n1").entries[0]).toMatchObject({ text: "Fix [Image 1] ", files: [{ pick }] });
  });

  it("may be all a message holds, and any kind of file is one", async () => {
    await uploaded(new File(["a"], "notes.xyz"));
    await expect(sendDraft("n1")).resolves.toBe(true);
    expect(dispatched()[0]).toMatchObject({ text: "", attachments: [{ type: "file", id: "up-1", name: "notes.xyz", mimeType: "application/octet-stream" }] });
  });

  it("comes back with a message that did not arrive, and goes again without being sent up twice", async () => {
    await uploaded();
    chatStore.getState().setDraft("n1", "Look");
    call.mockRejectedValueOnce(new EngineCallError("no"));
    await expect(sendDraft("n1")).resolves.toBe(false);
    expect(files().map((one) => one.state)).toEqual([{ status: "ready", uploadedId: "up-1" }]);
    await expect(sendDraft("n1")).resolves.toBe(true);
    expect(mocks.uploads).toHaveLength(1);
    expect(dispatched().map(({ messageId, attachments }) => [messageId, (attachments as unknown[]).length])).toEqual([[dispatched()[0].messageId, 1], [dispatched()[0].messageId, 1]]);
  });

  it("makes another message of it when the files are not the same any more", async () => {
    await uploaded();
    chatStore.getState().setDraft("n1", "Look");
    call.mockRejectedValueOnce(new EngineCallError("no"));
    await sendDraft("n1");
    removeFile("n1", files()[0].id);
    await sendDraft("n1");
    expect(dispatched()[1].messageId).not.toBe(dispatched()[0].messageId);
    expect(dispatched()[1].attachments).toEqual([]);
  });

  it("stays with a message kept in the chat as not sent", async () => {
    await uploaded();
    chatStore.getState().setDraft("n1", "Look");
    call.mockImplementationOnce((() => settle().then(() => Promise.reject(new EngineCallError("no")))) as never);
    const sent = sendDraft("n1");
    chatStore.getState().setDraft("n1", "Something else");
    await sent;
    expect(files()).toEqual([]);
    const entry = chatOf("n1").entries[0];
    expect(entry).toMatchObject({ unsent: true, files: [{ id: "up-1", name: "shot.png" }] });
    await expect(sendAgain("n1", entry.id)).resolves.toBe(true);
    expect(dispatched()[1]).toMatchObject({ text: "Look", attachments: [{ id: "up-1" }] });
  });

  it("says why it did not go up, and goes again when asked", async () => {
    const id = attachFile("n1", picture());
    await vi.waitFor(() => expect(mocks.uploads).toHaveLength(1));
    mocks.uploads[0].fail("The engine said no");
    await vi.waitFor(() => expect(files()[0].state).toEqual({ status: "failed", reason: "The engine said no" }));
    retryFile("n1", id);
    await vi.waitFor(() => expect(mocks.uploads).toHaveLength(2));
    mocks.uploads[1].done();
    await vi.waitFor(() => expect(files()[0].state.status).toBe("ready"));
  });

  it("is refused at once when it is empty or too large, with why", () => {
    attachFile("n1", new File([], "empty.txt"));
    const huge = picture("huge.png");
    Object.defineProperty(huge, "size", { value: 10 * 1024 * 1024 + 1 });
    attachFile("n1", huge);
    expect(files().map((one) => one.state)).toEqual([{ status: "failed", reason: "The file is empty", final: true }, { status: "failed", reason: "A picture can be 10 MB at most", final: true }]);
    expect(asked()).toEqual([]);
  });

  it("taken off, it stops going up, or is deleted from the engine", async () => {
    const id = attachFile("n1", picture());
    await vi.waitFor(() => expect(mocks.uploads).toHaveLength(1));
    removeFile("n1", id);
    expect(mocks.uploads[0].aborted).toBe(true);
    const other = await uploaded();
    removeFile("n1", other);
    await vi.waitFor(() => expect(asked().at(-1)).toEqual(["attachments.delete", { attachmentId: "up-2" }]));
    expect(files()).toEqual([]);
  });

  it("goes in the order attached, whichever finished first: the words count the pictures so", async () => {
    for (const name of ["red.png", "green.png", "blue.png"]) attachFile("n1", picture(name));
    await vi.waitFor(() => expect(mocks.uploads).toHaveLength(3));
    for (const upload of [...mocks.uploads].reverse()) {
      upload.done();
      await settle();
    }
    await vi.waitFor(() => expect(files().every((one) => one.state.status === "ready")).toBe(true));
    chatStore.getState().setDraft("n1", "[Image 1] [Image 2] [Image 3]");
    expect(await sendDraft("n1")).toBe(true);
    const sent = JSON.stringify((call.mock.calls as unknown as [string, unknown][]).filter(([tag]) => tag.startsWith("orchestration.")));
    const at = ["red.png", "green.png", "blue.png"].map((name) => sent.indexOf(name));
    expect(at[0]).toBeGreaterThan(-1);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("takes its reference in the words with it, and those after it count one less", async () => {
    const first = await uploaded();
    await uploaded(new File(["x"], "notes.txt", { type: "text/plain" }));
    await uploaded(picture("two.png"));
    chatStore.getState().setDraft("n1", "Old [Image 1], new [Image 2], not [Image 3]");
    removeFile("n1", first);
    expect(chatStore.getState().drafts.n1).toBe("Old, new [Image 1], not [Image 3]");
  });

  it("is read from the engine's own messages too", () => {
    connection.streams[0].give({ kind: "event", sequence: 2, event: { type: "message.updated", payload: { id: "m1", role: "user", text: "See", attachments: [{ type: "image", id: "a1", name: "one.png", mimeType: "image/png", sizeBytes: 3 }, { type: "image" }] } } });
    expect(chatOf("n1").entries[0]).toMatchObject({ files: [{ type: "image", id: "a1", name: "one.png", mimeType: "image/png", sizeBytes: 3 }] });
  });
});
