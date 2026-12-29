/**
 * One draft for each chat, whichever view shows it: the app keeps it (`@/engine/chatStore`, over a restart by
 * `@/engine/keptFields`), and the Chat view's page writes in it. The page's side is t3/drafts.ts.
 *
 * - Each change of a draft here gives it a new number (`rev`) and is told to the page. The page tells each of its own with
 *   the number it was made on: on the present one it is taken, on an older one it is not, and the page gets the present
 *   draft, joins its own change to it and tells again. So neither field writes older words over newer ones.
 * - A message sent empties its own field, which empties the other the same way.
 * - A file is named by the engine's id for it: both views send their files up to the same engine. Its bytes pass between the
 *   two windows of this PC, never through the proxy.
 * - A new chat's page has no card: its draft is kept here as the page says it, and given back to the next page.
 *
 * Only the page in the app's own window takes part. A paired browser keeps its drafts to itself (t3/bridge.ts).
 */
import { knownNodes } from "@/agents/canvasAgents";
import type { Attachment } from "@/engine/attachments";
import { fileSent, goesUpHere, heldFile, holdBytes, takeFiles, takeOverUploads } from "@/engine/chatFiles";
import { chatStore } from "@/engine/chatStore";
import { nodesStore, terminalOf } from "@/store/nodes";
import { ELSEWHERE, readDraftFile, readNewDrafts, type DraftFile, type NewDraft } from "./draftWords";

const NEW_KEY = "chat.newFields";

/** The number of each draft that changed in this run, whether or not a page was there. */
const revs = new Map<string, number>();
const heard = new Set<(nodeId: string) => void>();

/** What of a draft a page is told: not how far a file is. */
const keyOf = (text: string | undefined, files: readonly Attachment[] | undefined) =>
  JSON.stringify([text ?? "", (files ?? []).map(({ id, state }) => [id, state.status, state.status === "ready" ? state.uploadedId : ""])]);

chatStore.subscribe((now, before) => {
  if (now.drafts === before.drafts && now.files === before.files) return;
  for (const nodeId of new Set([now.drafts, before.drafts, now.files, before.files].flatMap((of) => Object.keys(of)))) {
    if (now.drafts[nodeId] === before.drafts[nodeId] && now.files[nodeId] === before.files[nodeId]) continue;
    if (keyOf(now.drafts[nodeId], now.files[nodeId]) === keyOf(before.drafts[nodeId], before.files[nodeId])) continue;
    revs.set(nodeId, revOf(nodeId) + 1);
    for (const hear of heard) hear(nodeId);
  }
});

const isWritten = (nodeId: string) => Boolean(chatStore.getState().drafts[nodeId]) || (chatStore.getState().files[nodeId]?.length ?? 0) > 0;
/** 0: nothing was ever written there in this run. */
const revOf = (nodeId: string) => revs.get(nodeId) ?? 0;

/** The card of a thread, of any project. */
const cardOf = (threadId: string) =>
  Object.entries(knownNodes()).find(([id, record]) => !nodesStore.getState().isClosed(id) && terminalOf(record)?.engine?.threadId === threadId)?.[0];
const threadOf = (nodeId: string) => (nodesStore.getState().isClosed(nodeId) ? undefined : terminalOf(knownNodes()[nodeId])?.engine?.threadId);

/** A picture the page must draw, and this run has no bytes of. */
const wantsBytes = ({ image, state }: Attachment) => image === true && state.status === "ready" && !heldFile(state.uploadedId);

/** A file as the page is told it. */
function toldFile({ id, name, image, pick, state }: Attachment): DraftFile {
  const up = state.status === "ready" ? state.uploadedId : id;
  const bytes = heldFile(up);
  const sent = fileSent(up);
  const about = { id, type: image ? ("image" as const) : ("file" as const), name, mimeType: sent?.mimeType ?? "application/octet-stream", sizeBytes: sent?.sizeBytes ?? 0 };
  // A picture with no bytes cannot be drawn there: it is shown by its name, as one to attach again.
  const gone = image === true && !bytes;
  return {
    ...about,
    ...(state.status === "ready" && !gone ? { uploadedId: state.uploadedId } : {}),
    ...(bytes && (image || state.status !== "ready") ? { bytes } : {}),
    ...(state.status === "failed" ? { failed: state.reason } : gone ? { failed: "" } : {}),
    ...(pick ? { pick } : {}),
  };
}

function keptNew(): NewDraft[] {
  try {
    return readNewDrafts(JSON.parse(localStorage.getItem(NEW_KEY) ?? "[]")) ?? [];
  } catch {
    return [];
  }
}

function keepNew(said: unknown) {
  const drafts = readNewDrafts(said);
  if (!drafts) return;
  // What the engine holds is found again by its id; the rest was in that page alone.
  const kept = drafts.map((draft) => ({ ...draft, files: draft.files.filter((file) => file.uploadedId).map(({ bytes: _, ...file }) => file) }));
  try {
    if (kept.length === 0) localStorage.removeItem(NEW_KEY);
    else localStorage.setItem(NEW_KEY, JSON.stringify(kept));
  } catch (error) {
    console.warn("a new chat's draft is not kept", error);
  }
}

/** Ties the drafts to one page. `picture`: a new chat's picture, its bytes got from the engine. */
export function draftsFor(tell: (message: object) => void, picture: (file: DraftFile) => Promise<File>) {
  let live = false;
  /** The page's change being taken: what it changes here is not news to the page. */
  let taking: string | null = null;
  /** The drafts to tell, each with the page's change it answers, if any. */
  const due = new Map<string, number | undefined>();
  const fetching = new Set<string>();

  function flush(nodeId: string) {
    if (!live || !due.has(nodeId)) return;
    const threadId = threadOf(nodeId);
    if (!threadId) return void due.delete(nodeId);
    const { drafts, files: all } = chatStore.getState();
    const files = all[nodeId] ?? [];
    // On its way up from here: told once it is there, or could not go. A moment, and the change that ends it comes here again.
    if (files.some(goesUpHere)) return;
    const missing = files.flatMap((file) => (wantsBytes(file) && file.state.status === "ready" && !fetching.has(file.state.uploadedId) ? [file.state.uploadedId] : []));
    if (missing.length > 0) {
      for (const id of missing) fetching.add(id);
      void Promise.allSettled(missing.map(holdBytes)).then(() => {
        flush(nodeId);
        // Asked for again the next time: the engine may only have been away.
        for (const id of missing) fetching.delete(id);
      });
      return;
    }
    const seq = due.get(nodeId);
    due.delete(nodeId);
    tell({ dp: "draft", threadId, rev: revOf(nodeId), text: drafts[nodeId] ?? "", files: files.map(toldFile), ...(seq === undefined ? {} : { seq }) });
  }

  const hear = (nodeId: string) => {
    if (!live || taking === nodeId) return;
    if (!due.has(nodeId)) due.set(nodeId, undefined);
    flush(nodeId);
  };
  heard.add(hear);

  /** The draft of a thread the page shows, when there is one. */
  const show = (threadId: string) => {
    const nodeId = cardOf(threadId);
    if (nodeId && isWritten(nodeId)) hear(nodeId);
  };

  return {
    show,
    /** The page is there: every draft written here, and the new chats' of the page before it. */
    ready() {
      live = true;
      const { drafts, files } = chatStore.getState();
      for (const nodeId of new Set([...Object.keys(drafts), ...Object.keys(files)])) hear(nodeId);
      void Promise.all(
        keptNew().map(async (draft) => ({
          ...draft,
          files: await Promise.all(draft.files.map(async (file) => (file.type === "image" ? { ...file, ...(await picture(file).then((bytes) => ({ bytes }), () => ({ uploadedId: undefined, failed: "" }))) } : file))),
        })),
      ).then((drafts) => live && tell({ dp: "newDrafts", drafts }));
    },
    /** A change the page made. */
    took(said: unknown) {
      const { threadId, seq, rev, text, files, elsewhere } = (said ?? {}) as Record<string, unknown>;
      if (typeof threadId !== "string" || typeof seq !== "number" || typeof text !== "string" || !Array.isArray(files)) return;
      const nodeId = cardOf(threadId);
      // No card yet (a new chat's first moment): the page keeps it, and tells it again when the agents change.
      if (!nodeId) return tell({ dp: "draft", threadId, seq, none: true });
      const store = chatStore.getState();
      store.setElsewhere(nodeId, Array.isArray(elsewhere) ? ELSEWHERE.filter((kind) => elsewhere.includes(kind)) : []);
      const onPresent = rev === null ? !revs.has(nodeId) && !isWritten(nodeId) : rev === revOf(nodeId);
      if (!onPresent) {
        due.set(nodeId, seq);
        return flush(nodeId);
      }
      taking = nodeId;
      try {
        store.setDraft(nodeId, text);
        takeFiles(nodeId, files.flatMap((file) => readDraftFile(file) ?? []), (file) => !goesUpHere(file));
      } finally {
        taking = null;
      }
      revs.set(nodeId, revOf(nodeId) + 1);
      tell({ dp: "draft", threadId, seq, rev: revOf(nodeId), took: true });
      // One of this field's own that the page has not been told of yet.
      if ((chatStore.getState().files[nodeId] ?? []).some(goesUpHere)) due.set(nodeId, undefined);
    },
    newDrafts: keepNew,
    stop() {
      live = false;
      heard.delete(hear);
      due.clear();
      takeOverUploads();
    },
  };
}
