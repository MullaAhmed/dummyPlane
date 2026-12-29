// Inside the Chat view's client: the drafts of its message field, one with those of the chats' cards. The app keeps them (its
// side, and the rule both follow: src/chat/client/drafts.ts); the page's own storage is new at every start of the app.
//
// Each change of a chat's draft in the page's store is told at once, one at a time: the next goes when the app answered. What
// the app says is joined to what was typed here meanwhile, and written into the store only when it differs from what stands
// there: the person's own words never come back to them, so their caret stays.
//
// The page writes a file into its words as a link to it (`t3-context:`); the app has `[Image 2]` for a picture and nothing for
// another file. What was picked in the app's browser is a picture with a name (src/engine/picked.ts): here it is the page's own
// record of an element and the picture of the same number, one chip. What else the page's words can link to (a terminal's lines, another chat) has no place on a card: it stays
// where it is here, and the app is told which kinds there are.

import { EMPTY, fromLetters, lettersFor, mergeDrafts, sameDraft, isEmpty, spliceOf, toLetters, type DraftFile, type Elsewhere, type Letters, type NewDraft, type SharedDraft } from "../src/chat/client/draftWords";
import { annotationOf, pickContextId, pickLink, type Picked } from "../src/engine/picked";

/** As the page has them (composerDraftStore.ts), what is read of them here. */
interface PageFile {
  id: string;
  type: "image" | "file";
  name: string;
  mimeType: string;
  sizeBytes: number;
  file: File | null;
  previewUrl?: string;
  uploadedAttachmentId?: string;
  uploadEnvironmentId?: string;
}
export interface PageDraft {
  prompt: string;
  images: PageFile[];
  files: PageFile[];
  nonPersistedImageIds: string[];
  persistedAttachments: { id: string }[];
  terminalContexts: unknown[];
  previewAnnotations: { id: string }[];
  reviewComments: unknown[];
  threadContexts: unknown[];
  environmentContexts: unknown[];
  replyTo: unknown;
}
interface Session {
  threadId: string;
  environmentId: string;
  projectId: string;
  logicalProjectKey: string;
  promotedTo?: unknown;
}
interface PageState {
  draftsByThreadKey: Record<string, PageDraft>;
  draftThreadsByThreadKey: Record<string, Session>;
  logicalProjectDraftThreadKeyByLogicalProjectKey: Record<string, string>;
  setPrompt: (target: never, prompt: string) => void;
}
interface Store<S> {
  getState: () => S;
  setState: (next: Partial<S>) => void;
  subscribe: (heard: (now: S, before: S) => void) => () => void;
}
type Upload = { status: string; environmentId: string; attachmentId?: string; reason?: string };

/** What the page's module of uploads hands over (the patch of attachmentUploadQueue.ts). */
export interface Page {
  store: Store<PageState>;
  uploads: Store<{ uploadsByImageId: Readonly<Record<string, Upload>> }>;
  /** The page's own key of a chat (`<environment>:<thread>`), read. Null for a new chat's. */
  threadOf: (key: string) => { environmentId: string; threadId: string } | null;
  /** The link the page writes into its words for a file, and the id in it. */
  linkOf: (file: PageFile) => { link: string; contextId: string };
  /** The engine has this file under `attachmentId`: it is not sent up again. */
  setUp: (id: string, upload: { status: "ready"; environmentId: string; attachmentId: string }) => void;
}

const LINK = /!?\[[^[\]\n]{0,512}\]\(t3-context:\/\/v1\/[a-z][a-z0-9-]{0,39}\/([a-z0-9_-]{1,128})\)/gi;

/** The page's words in pieces: what a card shows of each, and the link behind it. Hidden links keep the space the page puts after them. */
function piecesOf(prompt: string, pictures: ReadonlyMap<string, string>, letters: Letters): { raw: string; shown: string }[] {
  const pieces: { raw: string; shown: string }[] = [];
  let end = 0;
  const plain = (text: string) => {
    for (let i = 0; i < text.length; i++) pieces.push({ raw: text[i]!, shown: text[i]! });
  };
  for (const found of prompt.matchAll(LINK)) {
    if (found.index < end) continue;
    plain(prompt.slice(end, found.index));
    const picture = pictures.get(found[1]!);
    end = found.index + found[0].length;
    if (picture !== undefined) pieces.push({ raw: found[0], shown: letters.of(picture) });
    else {
      const space = prompt[end] === " " ? " " : "";
      pieces.push({ raw: found[0] + space, shown: "" });
      end += space.length;
    }
  }
  plain(prompt.slice(end));
  return pieces;
}

/** `prompt` with the words `next` (its pictures as letters) in place of those it shows: only what differs is touched, and no hidden link goes with it. */
export function withWords(prompt: string, next: string, pictures: ReadonlyMap<string, string>, letters: Letters, linkOf: (id: string) => string): string {
  const pieces = piecesOf(prompt, pictures, letters);
  const { start, end, text } = spliceOf(pieces.map((piece) => piece.shown).join(""), next);
  const added = Array.from(text, (letter) => {
    const id = letters.idOf(letter);
    return id === undefined ? letter : linkOf(id);
  }).join("");
  let at = 0;
  let out = "";
  let put = false;
  for (const { raw, shown } of pieces) {
    if (!put && at >= start && (shown !== "" || at > start)) {
      out += added;
      put = true;
    }
    // Hidden, or outside of what changed.
    if (shown === "" || at + shown.length <= start || at >= end) out += raw;
    at += shown.length;
  }
  return put ? out : out + added;
}

/** What stands in the page's field that no card can show. `picks`: what was picked in the app's browser, which a card does. */
function elsewhereOf(draft: PageDraft | undefined, picks: ReadonlyMap<string, Picked>): Elsewhere[] {
  if (!draft) return [];
  const kinds: [Elsewhere, boolean][] = [
    ["terminal", draft.terminalContexts.length > 0],
    ["review", draft.reviewComments.length > 0],
    ["page", draft.previewAnnotations.some(({ id }) => !picks.has(id))],
    ["chat", draft.threadContexts.length > 0],
    ["machine", draft.environmentContexts.length > 0],
    ["reply", draft.replyTo !== null && draft.replyTo !== undefined],
  ];
  return kinds.flatMap(([kind, there]) => (there ? [kind] : []));
}

interface Kept {
  environmentId: string;
  /** The number of the app's draft this field follows; null until the app said one. */
  rev: number | null;
  /** The draft both sides had last, as this field reads. */
  base: SharedDraft;
  /** The same in the app's words: the page links a file its words did not name, so the two can differ with nothing changed. */
  said: SharedDraft | null;
  elsewhere: string;
  /** Told and not answered yet. */
  flying?: { seq: number; draft: SharedDraft };
  /** The app has no card for it yet. */
  none?: boolean;
}

export function pageDrafts(tell: (message: Record<string, unknown>) => void) {
  let page: Page | null = null;
  let connected = false;
  let seq = 0;
  const chats = new Map<string, Kept>();
  /** The app's words that came before the page's store was there. */
  const early = new Map<string, Record<string, unknown>>();
  /** Files the app says cannot be shown here, as it said them. */
  const marked = new Map<string, DraftFile>();
  /** What was picked in the app's browser, by the number it shares with its picture. */
  const picks = new Map<string, Picked>();
  /** New chats are told once those of the page before are back: an empty list before that would lose them. */
  let newBack = false;
  let newSaid = "[]";

  const keyOf = ({ environmentId }: Kept, threadId: string) => `${environmentId}:${threadId}`;
  const draftOf = (kept: Kept, threadId: string) => page!.store.getState().draftsByThreadKey[keyOf(kept, threadId)];

  /** A file's link in the page's words: a picked thing's is its record's, which its picture goes with. */
  const linkOf = (file: PageFile) => {
    const pick = picks.get(file.id);
    return pick ? { link: pickLink(pick), contextId: pickContextId(pick.id) } : page!.linkOf(file);
  };

  function toldFile(file: PageFile): DraftFile {
    const said = marked.get(file.id);
    if (said && !file.file) return said;
    const upload = page!.uploads.getState().uploadsByImageId[file.id];
    const uploadedId = upload?.status === "ready" ? upload.attachmentId : file.uploadedAttachmentId;
    const { id, type, name, mimeType, sizeBytes } = file;
    return {
      id,
      type,
      name,
      mimeType,
      sizeBytes,
      ...(uploadedId ? { uploadedId } : {}),
      ...(file.file && (type === "image" || !uploadedId) ? { bytes: file.file } : {}),
      ...(!uploadedId && upload?.status === "failed" ? { failed: upload.reason ?? "" } : !uploadedId && !file.file ? { failed: "" } : {}),
      ...(picks.has(id) ? { pick: picks.get(id)! } : {}),
    };
  }

  const picturesOf = (draft: PageDraft) => new Map([...draft.images, ...draft.files.filter((file) => marked.get(file.id)?.type === "image")].map((file) => [linkOf(file).contextId, file.id]));

  function read(draft: PageDraft | undefined): SharedDraft {
    if (!draft) return EMPTY;
    const files = [...draft.images, ...draft.files].map(toldFile);
    const letters = lettersFor(draft.prompt);
    const shown = piecesOf(draft.prompt, picturesOf(draft), letters).map((piece) => piece.shown).join("");
    return { text: fromLetters(shown, files, letters), files };
  }

  /** Writes `next` into a draft of the page's store. */
  function write(key: string, target: unknown, environmentId: string, next: SharedDraft) {
    const { store, setUp } = page!;
    for (const { id, pick } of next.files) if (pick) picks.set(id, pick);
    if (!store.getState().draftsByThreadKey[key]) {
      if (isEmpty(next)) return;
      // The page makes the draft itself, with all it holds beside the words.
      store.getState().setPrompt(target as never, next.text || " ");
      if (next.files.length > 0 || !next.text) store.setState({ draftsByThreadKey: { ...store.getState().draftsByThreadKey, [key]: { ...store.getState().draftsByThreadKey[key]!, prompt: "" } } });
    }
    const draft = store.getState().draftsByThreadKey[key]!;
    const before = new Map([...draft.images, ...draft.files].map((file) => [file.id, file]));
    const made = next.files.map((file): PageFile => {
      const { id, type, name, mimeType, sizeBytes, uploadedId, bytes } = file;
      const had = before.get(id);
      const upload = page!.uploads.getState().uploadsByImageId[id];
      if (uploadedId && upload?.status !== "ready" && (type === "image" || had?.file)) setUp(id, { status: "ready", environmentId, attachmentId: uploadedId });
      if (had && !(marked.has(id) && (uploadedId || bytes))) return had;
      marked.delete(id);
      const about = { id, name, mimeType, sizeBytes };
      if (type === "image" && bytes) return { ...about, type, file: bytes, previewUrl: URL.createObjectURL(bytes) };
      if (type === "file" && uploadedId) return { ...about, type, file: bytes ?? null, uploadedAttachmentId: uploadedId, uploadEnvironmentId: environmentId };
      if (type === "file" && bytes) return { ...about, type, file: bytes };
      // As the page shows one it lost the bytes of: to be attached again, or taken off.
      marked.set(id, file);
      return { ...about, type: "file", file: null };
    });
    const letters = lettersFor(draft.prompt, next.text);
    const links = new Map(made.map((file) => [file.id, linkOf(file)]));
    let prompt = withWords(draft.prompt, toLetters(next, letters), picturesOf(draft), letters, (id) => links.get(id)?.link ?? "");
    const gone = [...before.values()].filter((file) => !links.has(file.id));
    for (const file of gone) prompt = prompt.replaceAll(`${linkOf(file).link} `, "").replaceAll(linkOf(file).link, "");
    // The page drops a file its words do not name at the next letter typed.
    for (const { link, contextId } of links.values()) if (!prompt.includes(`/${contextId})`)) prompt += `${prompt === "" || /\s$/.test(prompt) ? "" : " "}${link} `;
    const there = (id: string) => links.has(id);
    store.setState({
      draftsByThreadKey: {
        ...store.getState().draftsByThreadKey,
        [key]: {
          ...draft,
          prompt,
          images: made.filter((file) => file.type === "image"),
          files: made.filter((file) => file.type === "file"),
          previewAnnotations: [
            ...draft.previewAnnotations.filter(({ id }) => !picks.has(id) || there(id)),
            ...made.flatMap(({ id }) => (picks.has(id) && !draft.previewAnnotations.some((one) => one.id === id) ? [annotationOf(picks.get(id)!)] : [])),
          ],
          nonPersistedImageIds: draft.nonPersistedImageIds.filter(there),
          persistedAttachments: draft.persistedAttachments.filter(({ id }) => there(id)),
        },
      },
    });
    for (const file of gone) if (file.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(file.previewUrl);
  }

  /** Tells the app what changed in this field since it last knew. */
  function push(threadId: string) {
    const kept = chats.get(threadId);
    if (!page || !connected || !kept || kept.flying || kept.none) return;
    const draft = draftOf(kept, threadId);
    const now = read(draft);
    const elsewhere = elsewhereOf(draft, picks);
    if (sameDraft(now, kept.base) && elsewhere.join() === kept.elsewhere && (kept.rev !== null || isEmpty(now))) return;
    kept.elsewhere = elsewhere.join();
    kept.flying = { seq: ++seq, draft: now };
    tell({ draft: { threadId, seq, rev: kept.rev, text: now.text, files: now.files, elsewhere } });
  }

  function hear(message: Record<string, unknown>) {
    const { threadId, rev, text, files, took, none, environmentId } = message as { threadId: string; rev?: number; text?: string; files?: DraftFile[]; took?: true; none?: true; seq?: number; environmentId: string };
    if (typeof threadId !== "string") return;
    if (!page) {
      if (typeof text === "string") early.set(threadId, message);
      return;
    }
    let kept = chats.get(threadId);
    if (!kept) chats.set(threadId, (kept = { environmentId, rev: null, base: EMPTY, said: null, elsewhere: "" }));
    const flying = kept.flying?.seq === message.seq ? kept.flying : undefined;
    if (flying) kept.flying = undefined;
    if (none) {
      kept.none = true;
      return;
    }
    if (typeof rev !== "number") return;
    kept.rev = rev;
    kept.none = false;
    if (took && flying) kept.base = kept.said = flying.draft;
    else if (typeof text === "string" && Array.isArray(files)) {
      const told: SharedDraft = { text, files };
      // The app's words as they were: what this field reads in them is no change of the app's.
      const theirs = kept.said && sameDraft(told, kept.said) ? kept.base : told;
      const mine = read(draftOf(kept, threadId));
      const next = mergeDrafts(kept.base, mine, theirs);
      if (!sameDraft(next, mine)) write(keyOf(kept, threadId), { environmentId: kept.environmentId, threadId }, kept.environmentId, next);
      kept.said = told;
      kept.base = sameDraft(next, theirs) ? read(draftOf(kept, threadId)) : theirs;
    }
    push(threadId);
  }

  const due = new Set<string>();
  /** After the change that is under way: a message sent empties the words and the files in one go. */
  const soon = (what: string) => {
    if (due.size === 0)
      queueMicrotask(() => {
        const now = [...due];
        due.clear();
        for (const one of now) if (one === "") pushNew();
        else push(one);
      });
    due.add(what);
  };

  /** The new chats' unsent pages, which no card shows. */
  function pushNew() {
    if (!page || !connected || !newBack) return;
    const { draftThreadsByThreadKey: sessions, draftsByThreadKey: drafts } = page.store.getState();
    const list = Object.entries(sessions).flatMap(([draftId, session]): NewDraft[] => {
      const draft = drafts[draftId];
      if (session.promotedTo || !draft || (!draft.prompt.trim() && draft.images.length + draft.files.length === 0)) return [];
      return [{ draftId, session: session as unknown as Record<string, unknown>, prompt: draft.prompt, files: [...draft.images, ...draft.files].map(toldFile).map(({ bytes: _, ...file }) => file) }];
    });
    const said = JSON.stringify(list);
    if (said === newSaid) return;
    newSaid = said;
    tell({ newDrafts: JSON.parse(said) as unknown });
  }

  function hearNew(message: Record<string, unknown>) {
    if (!page) return void early.set("", message);
    const { store } = page;
    for (const { draftId, session, prompt, files } of Array.isArray(message.drafts) ? (message.drafts as NewDraft[]) : []) {
      const kept = session as unknown as Session;
      const { environmentId, logicalProjectKey } = kept;
      const state = store.getState();
      // In this page's storage already.
      if (state.draftThreadsByThreadKey[draftId] || environmentId !== message.environmentId || !logicalProjectKey) continue;
      // As the page left it. A project may have several written ones, each a row of the list; one begun here meanwhile stays the project's own.
      store.setState({
        draftThreadsByThreadKey: { ...state.draftThreadsByThreadKey, [draftId]: kept },
        logicalProjectDraftThreadKeyByLogicalProjectKey: { [logicalProjectKey]: draftId, ...state.logicalProjectDraftThreadKeyByLogicalProjectKey },
      });
      const links = new Map(files.map((file) => [linkOf({ ...file, file: null }).contextId, file.id]));
      write(draftId, draftId, environmentId, { text: "", files });
      // Its words as they were, each file where it stood. A link to what did not come back would lead nowhere.
      const words = piecesOf(prompt, links, lettersFor(prompt)).flatMap((piece) => (piece.shown === "" ? [] : [piece.raw]));
      store.getState().setPrompt(draftId as never, words.join(""));
    }
    newBack = true;
    pushNew();
  }

  return {
    /** The page's store is there. */
    attach(given: Page) {
      if (page) return;
      page = given;
      const { store, uploads, threadOf } = page;
      // What this page's storage held from the page before, of the same run: the app may have newer.
      for (const [key, draft] of Object.entries(store.getState().draftsByThreadKey)) {
        const at = threadOf(key);
        if (at) chats.set(at.threadId, { environmentId: at.environmentId, rev: null, base: read(draft), said: null, elsewhere: "" });
      }
      store.subscribe((now, before) => {
        if (now.draftThreadsByThreadKey !== before.draftThreadsByThreadKey) soon("");
        if (now.draftsByThreadKey === before.draftsByThreadKey) return;
        for (const key of new Set([...Object.keys(now.draftsByThreadKey), ...Object.keys(before.draftsByThreadKey)])) {
          if (now.draftsByThreadKey[key] === before.draftsByThreadKey[key]) continue;
          const at = threadOf(key);
          if (!at) {
            soon("");
            continue;
          }
          if (!chats.has(at.threadId)) chats.set(at.threadId, { environmentId: at.environmentId, rev: null, base: EMPTY, said: null, elsewhere: "" });
          soon(at.threadId);
        }
      });
      uploads.subscribe((now, before) => {
        const moved = Object.keys(now.uploadsByImageId).filter((id) => now.uploadsByImageId[id]?.status !== before.uploadsByImageId[id]?.status);
        if (moved.length === 0) return;
        for (const [key, draft] of Object.entries(store.getState().draftsByThreadKey)) if ([...draft.images, ...draft.files].some((file) => moved.includes(file.id))) soon(threadOf(key)?.threadId ?? "");
      });
      const waited = [...early];
      early.clear();
      for (const [threadId, message] of waited) if (threadId === "") hearNew(message);
      else hear(message);
      for (const threadId of chats.keys()) push(threadId);
    },
    /** The app answered the hello. */
    connected() {
      connected = true;
      for (const threadId of chats.keys()) push(threadId);
    },
    /** The app's cards changed: a chat that had none may have one. */
    again() {
      for (const [threadId, kept] of chats) {
        if (!kept.none) continue;
        kept.none = false;
        push(threadId);
      }
    },
    hear,
    hearNew,
  };
}
