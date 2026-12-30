// Pictures by their numbers in the Chat view's page (src/engine/pictureNumbers.ts has the rule). Upstream's modules are not in
// this checkout, so the patches' own lines run here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { transpile } from "typescript";
import { afterEach, describe, expect, it } from "vitest";
import { sentByNumber } from "../src/engine/pictureNumbers";

const { patches } = JSON.parse(readFileSync(join(__dirname, "manifest.json"), "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
const edits = (file: string) => (patches[file]?.edits ?? []).map(([, to]) => to);
const page = globalThis as { __dpBridge?: object };
afterEach(() => void delete page.__dpBridge);

it("sends a picture by its number, and a message as it is outside dummyPlane", () => {
  const code = edits("packages/client-runtime/src/operations/commands.ts").find((to) => to.includes("function dpByNumber"))!;
  const byNumber = new Function(transpile(`${code.slice(0, code.indexOf("export const"))}\nreturn dpByNumber;`))() as (message: object) => object;
  const message = {
    text: "Make ![image.png](t3-context://v1/image/image_a) red",
    attachments: [{ type: "image", id: "a" }],
    context: { version: 1, records: [{ version: 1, kind: "image", contextId: "image_a", label: "image.png", attachmentId: "a" }] },
  };
  expect(byNumber(message)).toBe(message);
  page.__dpBridge = { sentByNumber };
  expect(byNumber(message)).toEqual({ text: "Make [Image 1] red" });
});

it("counts those of the field by their place: a waiting message's own first, anew when one goes", () => {
  const lines = edits("apps/web/src/components/composerContextPresentation.tsx").find((to) => to.includes("const dpNumberOf"))!;
  const code = lines.split("\n").filter((line) => /const dp(Pictures|NumberOf)/.test(line)).join("\n");
  const numbers = (input: object, ids: string[]) => (new Function("input", "ids", transpile(`${code}\nreturn ids.map(dpNumberOf);`)) as (input: object, ids: string[]) => unknown[])(input, ids);
  const image = (id: string) => ({ type: "image", id });
  expect(numbers({ images: ["a", "b", "c"].map(image) }, ["a", "b", "c"])).toEqual([1, 2, 3]);
  expect(numbers({ images: ["b", "c"].map(image) }, ["a", "b", "c"])).toEqual([undefined, 1, 2]);
  expect(numbers({ existingAttachments: [{ attachment: image("old") }, { attachment: { type: "file", id: "notes" } }], images: [image("new")] }, ["old", "notes", "new"])).toEqual([1, undefined, 2]);
});

it("copies a picture as it reads, and any other thing the words point at as the page does", () => {
  const code = edits("apps/web/src/components/chat/TimelineUserMessageRow.tsx").join("\n").split("\n").find((line) => line.includes("const dpCopied ="))!;
  const copied = new Function(transpile(`${code}\nreturn dpCopied;`))() as (reference: object) => string | null;
  expect(copied({ kind: "image", label: "Image 2", source: "" })).toBe("[Image 2]");
  expect(copied({ kind: "image", label: "image.png", source: "" })).toBeNull();
  expect(copied({ kind: "thread", label: "Image 2", source: "" })).toBeNull();
});

describe("everywhere the page names a picture", () => {
  const chat = "apps/web/src/components/chat/";
  it.each([
    ["every way a message goes, a waiting one's change too", "packages/client-runtime/src/operations/commands.ts", ["dpByNumber({ text: input.message.text, context: remapped, attachments })", "const dpEdit = dpByNumber(", "text: dpEdit.text", "records: [] }"]],
    ["what the engine says of a sent one", "apps/web/src/session-logic.ts", ["?.shownByNumber?.(item)"]],
    ["one on its way, and one read back from a saved session", `${chat}TimelineUserMessageRow.tsx`, ["dpBridge?.shownByNumber?.(dpMessage)", "<DpPictureNumber number={dpNumberOf(image)} name={dpPickedName(image)} />", "dpRef={dpImage ?"]],
    ["its words' chip, for what was picked in the browser too", `${chat}UserMessageContextChips.tsx`, ["dpRef={context.dpRef}", "label={context.dpRef ?? record.label}"]],
    ["the field's chip", "apps/web/src/components/composerContextPresentation.tsx", ["dpRef={props.dpNumber && `[Image ${props.dpNumber}]`}", "label={props.dpNumber ? `[Image ${props.dpNumber}]` : dpName}"]],
    ["the pictures over the field, those of a waiting message, and the phone's small ones", `${chat}ComposerAttachmentStrip.tsx`, ["<DpPictureNumber number={dpAfter + images.indexOf(ready) + 1} />", "attachments.filter((one) => one.attachment.type === \"image\")", "<DpPictureNumber number={dpAt + 1} small />"]],
    ["what was picked in the browser, over the field with its cross", `${chat}useComposerImageGroups.ts`, ["standaloneComposerImages: composerImages,"]],
    ["a waiting message, and the field it is changed in", `${chat}useQueuedRunEdit.ts`, ["__dpBridge?.shownByNumber?.("]],
    ["the waiting messages' pictures", `${chat}QueuedRunsControl.tsx`, ["<DpPictureNumber number={dpAt + 1} small />"]],
    ["words copied out of a message and pasted", "apps/web/src/components/composerInlineTokenPaste.ts", ["__dpBridge?.linkedByNumber?.("]],
  ])("%s", (_what, file, asks) => {
    const put = edits(file).join("\n");
    for (const ask of asks) expect(put).toContain(ask);
  });
});
