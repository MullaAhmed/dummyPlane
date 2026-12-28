// The Chat view's rule for a change to a waiting message that the agent took up (the queuedMessageEdit.ts patch): upstream's
// module is not in this checkout, so the patch's own lines run here, over a store that keeps what it is given.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";

const { patches } = JSON.parse(readFileSync(join(__dirname, "manifest.json"), "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
const [, code] = patches["apps/web/src/components/chat/queuedMessageEdit.ts"].edits[0];

const EMPTY = { prompt: "", images: [], files: [], terminalContexts: [], previewAnnotations: [], reviewComments: [], threadContexts: [], environmentContexts: [] };
type Draft = Record<keyof typeof EMPTY, unknown>;

function recover(edited: Partial<Draft>, field: Partial<Draft>, recovery = "discarded") {
  const drafts: Record<string, Draft> = { edit: { ...EMPTY, ...edited }, thread: { ...EMPTY, ...field } };
  const set = (key: keyof Draft) => (at: string, value: unknown) => void (drafts[at] = { ...drafts[at], [key]: value });
  const add = (key: "images" | "files") => (at: string, more: unknown[]) => set(key)(at, [...(drafts[at][key] as unknown[]), ...more]);
  const store = {
    getComposerDraft: (at: string) => drafts[at],
    setPrompt: set("prompt"),
    addImages: add("images"),
    addFiles: add("files"),
    setTerminalContexts: set("terminalContexts"),
    setPreviewAnnotations: set("previewAnnotations"),
    setReviewComments: set("reviewComments"),
    setThreadContexts: set("threadContexts"),
    setEnvironmentContexts: set("environmentContexts"),
    clearComposerContent: (at: string) => void (drafts[at] = { ...EMPTY }),
    clearDraftThread: () => undefined,
  };
  const discard = vi.fn();
  const has = (draft: Draft) => Object.values(draft).some((value) => (value as string | unknown[]).length > 0);
  const run = new Function("input", "recovery", "draft", "recoveredDraft", "store", "discardQueuedEditDraft", "composerDraftHasUserContent", `if (recovery === "kept") {\n${code}`);
  const said = run({ editTarget: "edit", threadTarget: "thread", originalText: "And the tests" }, recovery, drafts.edit, drafts.edit, store, discard, has);
  return { said, thread: drafts.thread, discard };
}

it("puts the change after the words in the field, its files after theirs, and says it was kept", () => {
  const { said, thread, discard } = recover({ prompt: "And all the tests", images: ["b"] }, { prompt: "Half a thought", images: ["a"] });
  expect(said).toBe("kept");
  expect(thread).toMatchObject({ prompt: "Half a thought\n\nAnd all the tests", images: ["a", "b"] });
  expect(discard).not.toHaveBeenCalled();
});

it("drops one with nothing typed in it, and one left as it was", () => {
  expect(recover({ prompt: "" }, { prompt: "Half a thought" })).toMatchObject({ said: "discarded", thread: { prompt: "Half a thought" } });
  expect(recover({ prompt: "And the tests" }, { prompt: "Half a thought" })).toMatchObject({ said: "discarded", thread: { prompt: "Half a thought" } });
});
