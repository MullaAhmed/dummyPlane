// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "zustand";
import { attachFile, attachPicked, removeFile } from "../src/engine/chatFiles";
import { keepFields } from "../src/engine/keptFields";
import { draftsFor } from "../src/chat/client/drafts";
import { chatStore } from "../src/engine/chatStore";
import { engineLink } from "../src/engine/link";
import { nodesStore, type NodeRecord } from "../src/store/nodes";
import { pageDrafts, type Page, type PageDraft } from "./drafts";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));
const up = vi.hoisted(() => ({ hold: undefined as Promise<void> | undefined }));
vi.mock("../src/engine/upload", () => ({ uploadBytes: () => up.hold ?? Promise.resolve() }));

const KEY = "env:th-1";
const blank = (): PageDraft => ({ prompt: "", images: [], files: [], nonPersistedImageIds: [], persistedAttachments: [], terminalContexts: [], previewAnnotations: [], reviewComments: [], threadContexts: [], environmentContexts: [], replyTo: null });
type State = ReturnType<Page["store"]["getState"]>;

/** The page's store as far as it is used, `drafts` being what its storage held. */
function pageStore(drafts: Record<string, PageDraft> = {}) {
  const store = createStore<State>()((set) => ({
    draftsByThreadKey: drafts,
    draftThreadsByThreadKey: {},
    logicalProjectDraftThreadKeyByLogicalProjectKey: {},
    setPrompt: (target, prompt) => {
      const at = target as unknown as string | { environmentId: string; threadId: string };
      const key = typeof at === "string" ? at : `${at.environmentId}:${at.threadId}`;
      set((s) => ({ draftsByThreadKey: { ...s.draftsByThreadKey, [key]: { ...(s.draftsByThreadKey[key] ?? blank()), prompt } } }));
    },
  }));
  const uploads = createStore<{ uploadsByImageId: Record<string, { status: string; environmentId: string; attachmentId?: string }> }>()(() => ({ uploadsByImageId: {} }));
  const page: Page = {
    store,
    uploads,
    threadOf: (key) => (key.startsWith("env:") ? { environmentId: "env", threadId: key.slice(4) } : null),
    linkOf: ({ id, type, name }) => ({ contextId: `${type}_${id}`, link: `${type === "image" ? "!" : ""}[${name}](t3-context://v1/${type}/${type}_${id})` }),
    setUp: (id, upload) => uploads.setState((s) => ({ uploadsByImageId: { ...s.uploadsByImageId, [id]: upload } })),
  };
  return { store, uploads, page };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
let open: (() => void)[] = [];

/** A page of the Chat view tied to the app; what they say waits in `mail` when it is held. */
function openPage(drafts?: Record<string, PageDraft>) {
  const { store, uploads, page } = pageStore(drafts);
  const mail = { held: false, waiting: [] as (() => void)[] };
  const post = (go: () => void) => (mail.held ? mail.waiting.push(go) : queueMicrotask(go));
  let alive = true;
  const side = pageDrafts((message) => post(() => (message.draft ? app.took(message.draft) : app.newDrafts(message.newDrafts))));
  const app = draftsFor(
    (message) => post(() => alive && ((message as { dp: string }).dp === "draft" ? side.hear({ ...message, environmentId: "env" }) : side.hearNew({ ...message, environmentId: "env" }))),
    (file) => Promise.resolve(new File(["x"], file.name)),
  );
  side.attach(page);
  side.connected();
  app.ready();
  const close = () => {
    if (!alive) return;
    alive = false;
    app.stop();
  };
  open.push(close);
  return {
    store,
    uploads,
    side,
    close,
    hold: () => void (mail.held = true),
    letGo: () => {
      mail.held = false;
      for (const go of mail.waiting.splice(0)) go();
    },
    prompt: () => store.getState().draftsByThreadKey[KEY]?.prompt ?? "",
    draft: () => store.getState().draftsByThreadKey[KEY],
    type: (prompt: string) => store.getState().setPrompt({ environmentId: "env", threadId: "th-1" } as never, prompt),
    set: (next: Partial<PageDraft>) => store.setState((s) => ({ draftsByThreadKey: { ...s.draftsByThreadKey, [KEY]: { ...(s.draftsByThreadKey[KEY] ?? blank()), ...next } } })),
  };
}

const card = () => ({ text: chatStore.getState().drafts.n1 ?? "", files: chatStore.getState().files.n1 ?? [] });
const write = (text: string) => chatStore.getState().setDraft("n1", text);
const node = { workspaceId: "w", kind: "terminal", payload: { engine: { threadId: "th-1", model: "m" }, cwd: "D:/p" } } as unknown as NodeRecord;

let rpc: ReturnType<typeof vi.fn>;
let n = 0;
beforeEach(() => {
  localStorage.clear();
  up.hold = undefined;
  rpc = vi.fn((tag: string) => Promise.resolve(tag === "attachments.createUploadUrl" ? { attachmentId: `up-${++n}`, relativeUrl: "/u" } : { relativeUrl: "/a" }));
  vi.spyOn(engineLink, "connection", "get").mockReturnValue({ url: "http://engine", call: rpc } as never);
  nodesStore.setState({ nodes: { n1: node } });
});
afterEach(async () => {
  for (const close of open.splice(0)) close();
  chatStore.getState().setDraft("n1", "");
  chatStore.getState().setFiles("n1", []);
  chatStore.getState().setElsewhere("n1", []);
  await tick();
  vi.restoreAllMocks();
});

const shot = () => new File(["x"], "shot.png", { type: "image/png" });

describe("one draft for a chat", () => {
  it("shows in the page what was written on the card, and on the card what was written in the page", async () => {
    write("from the card");
    const page = openPage();
    await tick();
    expect(page.prompt()).toBe("from the card");
    page.type("from the card, and the page");
    await tick();
    expect(card().text).toBe("from the card, and the page");
  });

  it("never writes into the page what was typed there", async () => {
    const page = openPage();
    await tick();
    const writes = vi.spyOn(page.store, "setState");
    for (const words of ["h", "he", "hel", "help"]) {
      page.type(words);
      await tick();
    }
    expect(card().text).toBe("help");
    expect(writes).not.toHaveBeenCalled();
  });

  it("loses nothing when the view is left in the middle of a sentence, the next page having older words in its storage", async () => {
    const first = openPage();
    await tick();
    first.type("half a sen");
    const old = { ...first.draft()! };
    first.type("half a sentence");
    await tick();
    first.close();
    write("half a sentence, whole on the card");
    const second = openPage({ [KEY]: old });
    await tick();
    expect(second.prompt()).toBe("half a sentence, whole on the card");
    expect(card().text).toBe("half a sentence, whole on the card");
  });

  it("empties both when either sends", async () => {
    const page = openPage();
    await tick();
    page.type("send me");
    await tick();
    page.set({ prompt: "" });
    await tick();
    expect(card().text).toBe("");
    write("and me");
    await tick();
    expect(page.prompt()).toBe("and me");
    write("");
    await tick();
    expect(page.prompt()).toBe("");
  });

  it("does not give back to a page opened later what was sent from the card meanwhile", async () => {
    const first = openPage();
    await tick();
    first.type("sent once");
    await tick();
    const old = { ...first.draft()! };
    first.close();
    write("");
    const second = openPage({ [KEY]: old });
    await tick();
    expect(second.prompt()).toBe("");
    expect(card().text).toBe("");
  });

  it("joins what both fields wrote before either heard of the other", async () => {
    write("one two");
    const page = openPage();
    await tick();
    page.hold();
    page.type("ONE two");
    write("one two three");
    await tick();
    page.letGo();
    await tick();
    expect(page.prompt()).toBe("ONE two three");
    expect(card().text).toBe("ONE two three");
  });

  it("keeps in the page what it cannot give the app yet, and gives it once the chat has its card", async () => {
    nodesStore.setState({ nodes: {} });
    const page = openPage();
    page.type("a chat with no card");
    await tick();
    expect(page.prompt()).toBe("a chat with no card");
    nodesStore.setState({ nodes: { n1: node } });
    page.side.again();
    await tick();
    expect(card().text).toBe("a chat with no card");
  });

  it("is there again after a restart, what was written in the page too", async () => {
    const kept = new Map<string, string>();
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) };
    const stop = keepFields(storage, () => Promise.resolve(["n1"]));
    const page = openPage();
    await tick();
    page.type("over the night");
    await tick();
    stop();
    page.close();
    write("");
    const again = keepFields(storage, () => Promise.resolve(["n1"]));
    const next = openPage();
    await tick();
    expect(next.prompt()).toBe("over the night");
    again();
  });
});

describe("the files of the draft", () => {
  it("gives the page the card's files by the engine's id, a picture where the words name it", async () => {
    attachFile("n1", shot());
    attachFile("n1", new File(["x"], "notes.txt", { type: "text/plain" }));
    write("see [Image 1] now");
    await tick();
    const page = openPage();
    await tick();
    const [picture, notes] = card().files;
    const draft = page.draft()!;
    expect(draft.images[0]).toMatchObject({ id: picture!.id, name: "shot.png", type: "image" });
    expect(page.uploads.getState().uploadsByImageId[picture!.id]).toMatchObject({ status: "ready", attachmentId: (picture!.state as { uploadedId: string }).uploadedId });
    expect(draft.files[0]).toMatchObject({ id: notes!.id, file: null, uploadedAttachmentId: (notes!.state as { uploadedId: string }).uploadedId, uploadEnvironmentId: "env" });
    expect(draft.prompt).toContain(`see ![shot.png](t3-context://v1/image/image_${picture!.id}) now`);
    // The page's own link to the file is no change of the words.
    expect(card().text).toBe("see [Image 1] now");
  });

  it("gives the card the page's, and takes over what the page was still sending up when it goes", async () => {
    const page = openPage();
    await tick();
    const file = { id: "p1", type: "image" as const, name: "shot.png", mimeType: "image/png", sizeBytes: 1, file: shot(), previewUrl: "blob:x" };
    page.set({ prompt: "look ![shot.png](t3-context://v1/image/image_p1) ", images: [file] });
    await tick();
    expect(card().text).toBe("look [Image 1] ");
    expect(card().files).toMatchObject([{ id: "p1", image: true, state: { status: "uploading" } }]);
    page.close();
    await tick();
    expect(card().files).toMatchObject([{ id: "p1", state: { status: "ready" } }]);
  });

  it("knows the page's file once it is up, takes it off with its message, and deletes nothing in the engine", async () => {
    const page = openPage();
    await tick();
    page.set({ prompt: "![shot.png](t3-context://v1/image/image_p2) ", images: [{ id: "p2", type: "image", name: "shot.png", mimeType: "image/png", sizeBytes: 1, file: shot() }] });
    page.uploads.setState({ uploadsByImageId: { p2: { status: "ready", environmentId: "env", attachmentId: "theirs" } } });
    await tick();
    expect(card().files).toMatchObject([{ state: { status: "ready", uploadedId: "theirs" } }]);
    page.set({ prompt: "", images: [] });
    await tick();
    expect(card()).toEqual({ text: "", files: [] });
    expect(rpc).not.toHaveBeenCalledWith("attachments.delete", expect.anything());
  });

  it("takes a file off the page when it is taken off the card, with its link", async () => {
    attachFile("n1", shot());
    write("a [Image 1] b");
    await tick();
    const page = openPage();
    await tick();
    chatStore.getState().setFiles("n1", []);
    write("a b");
    await tick();
    expect(page.draft()).toMatchObject({ prompt: "a b", images: [] });
  });

  it("tells the page of the card's file once it is up, and loses none that a message sent meanwhile did not take", async () => {
    let done = () => {};
    up.hold = new Promise((resolve) => (done = resolve));
    const page = openPage();
    await tick();
    page.type("go");
    await tick();
    attachFile("n1", new File(["x"], "big.txt", { type: "text/plain" }));
    await tick();
    expect(page.draft()!.files).toEqual([]);
    page.type("");
    await tick();
    done();
    await tick();
    expect(card().files).toHaveLength(1);
    expect(page.draft()!.files).toMatchObject([{ name: "big.txt" }]);
    expect(page.prompt()).not.toContain("go");
    expect(card().text).not.toContain("go");
  });
});

describe("what a card cannot show", () => {
  const LINES = "[lines](t3-context://v1/terminal/terminal_1)";

  it("stays in the page, and the card says so", async () => {
    const page = openPage();
    await tick();
    page.set({ prompt: `why ${LINES} here`, terminalContexts: [{}] });
    await tick();
    expect(card().text).toBe("why here");
    expect(chatStore.getState().elsewhere.n1).toEqual(["terminal"]);
    write("why here, then");
    await tick();
    expect(page.prompt()).toBe(`why ${LINES} here, then`);
    write("");
    await tick();
    expect(page.prompt()).toBe(`${LINES} `);
  });
});

describe("a new chat's unsent page", () => {
  it("keeps every written one of a project, and what was begun in the new page", async () => {
    localStorage.setItem("chat.newFields", JSON.stringify(["d1", "d2"].map((draftId) => ({ draftId, session: { ...session, threadId: draftId }, prompt: `words of ${draftId}`, files: [] }))));
    const page = openPage();
    page.store.setState({ draftThreadsByThreadKey: { d3: session }, draftsByThreadKey: { d3: { ...blank(), prompt: "begun now" } }, logicalProjectDraftThreadKeyByLogicalProjectKey: { proj: "d3" } });
    await tick();
    const { draftsByThreadKey, logicalProjectDraftThreadKeyByLogicalProjectKey } = page.store.getState();
    expect(Object.fromEntries(Object.entries(draftsByThreadKey).map(([id, draft]) => [id, draft.prompt]))).toEqual({ d1: "words of d1", d2: "words of d2", d3: "begun now" });
    expect(logicalProjectDraftThreadKeyByLogicalProjectKey.proj).toBe("d3");
    expect((JSON.parse(localStorage.getItem("chat.newFields")!) as unknown[]).length).toBe(3);
  });

  const session = { threadId: "th-new", environmentId: "env", projectId: "p", logicalProjectKey: "proj", createdAt: "now" };

  it("is there in the first page after a restart, with its file, and gone once sent", async () => {
    const page = openPage();
    await tick();
    page.store.setState((s) => ({
      draftThreadsByThreadKey: { d1: session },
      draftsByThreadKey: { ...s.draftsByThreadKey, d1: { ...blank(), prompt: "new [a.txt](t3-context://v1/file/file_f1) idea", files: [{ id: "f1", type: "file", name: "a.txt", mimeType: "text/plain", sizeBytes: 1, file: null, uploadedAttachmentId: "up-f", uploadEnvironmentId: "env" }] } },
    }));
    await tick();
    page.close();
    const next = openPage();
    await tick();
    const state = next.store.getState();
    expect(state.draftThreadsByThreadKey.d1).toMatchObject(session);
    expect(state.draftsByThreadKey.d1!.prompt).toBe("new [a.txt](t3-context://v1/file/file_f1) idea");
    expect(state.draftsByThreadKey.d1!.files).toMatchObject([{ id: "f1", uploadedAttachmentId: "up-f" }]);
    next.store.setState({ draftThreadsByThreadKey: {}, draftsByThreadKey: {} });
    await tick();
    next.close();
    const last = openPage();
    await tick();
    expect(last.store.getState().draftsByThreadKey).toEqual({});
  });
});

describe("something picked in the app's browser", () => {
  const PICK = { id: "p9", label: "button “Buy” · Shop", pageUrl: "https://shop.test/", pageTitle: "Shop", tag: "button", selector: "#buy", html: "<button>", looks: "role: button", component: null, file: null, line: null };
  const LINK = "[button “Buy” · Shop](t3-context://v1/preview-annotation/preview-annotation_p9)";
  const begun = async () => {
    write("Make this green:");
    const page = openPage();
    await tick();
    attachPicked("n1", shot(), PICK);
    await tick();
    await tick();
    return page;
  };

  it("is on the card a picture with a name, and in the page its own record with the picture of the same number", async () => {
    const page = await begun();
    expect(card()).toMatchObject({ text: "Make this green: [Image 1] ", files: [{ id: "p9", image: true, pick: PICK, state: { status: "ready" } }] });
    expect(page.prompt()).toBe(`Make this green: ${LINK} `);
    expect(page.draft()).toMatchObject({ images: [{ id: "p9" }], previewAnnotations: [{ id: "p9", comment: "", pageTitle: PICK.label, elements: [{ element: { tagName: "button", selector: "#buy" } }] }] });
    // It has its place on the card: nothing is said to stay in the page.
    expect(chatStore.getState().elsewhere.n1 ?? []).toEqual([]);
  });

  it("keeps what it is while the page's words change, and goes from both with its chip", async () => {
    const page = await begun();
    page.type(`Make this blue: ${LINK} `);
    await tick();
    expect(card()).toMatchObject({ text: "Make this blue: [Image 1] ", files: [{ id: "p9", pick: PICK }] });
    // As the page takes a chip off: its words, its record and its picture.
    page.set({ prompt: "Make this blue: ", images: [], previewAnnotations: [] });
    await tick();
    expect(card()).toMatchObject({ text: "Make this blue: ", files: [] });
  });

  it("leaves the page when it is taken off the card", async () => {
    const page = await begun();
    removeFile("n1", "p9");
    await tick();
    expect(page.draft()).toMatchObject({ images: [], previewAnnotations: [] });
    expect(page.prompt()).not.toContain("t3-context");
  });

  it("is taken from the page only when it is whole and of its own picture", async () => {
    const page = await begun();
    page.side.hear({ threadId: "th-1", environmentId: "env", rev: 99, text: "[Image 1]", files: [{ id: "q1", type: "image", name: "a.png", mimeType: "image/png", sizeBytes: 1, uploadedId: "u", bytes: shot() }] });
    await tick();
    expect(page.draft()!.previewAnnotations.map(({ id }) => id)).not.toContain("q1");
  });
});
