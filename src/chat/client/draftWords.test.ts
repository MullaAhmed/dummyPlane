import { expect, it } from "vitest";
import { mergeDrafts, mergeText, type DraftFile } from "./draftWords";

const image = (id: string, more: Partial<DraftFile> = {}): DraftFile => ({ id, type: "image", name: `${id}.png`, mimeType: "image/png", sizeBytes: 1, ...more });

it("takes the only side that changed", () => {
  expect(mergeText("abc", "abc", "abcd")).toBe("abcd");
  expect(mergeText("abc", "xabc", "abc")).toBe("xabc");
});

it("keeps both changes, and both words where they touch", () => {
  expect(mergeText("one two", "ONE two", "one two three")).toBe("ONE two three");
  expect(mergeText("say ", "say yes", "say no")).toBe("say no\nyes");
});

it("does not bring back the words one side sent", () => {
  expect(mergeText("fix it", "", "fix it now")).toBe(" now");
  expect(mergeText("fix it", "fiXx it", "")).toBe("X");
});

it("counts the pictures anew when one goes on one side and another comes on the other", () => {
  const base = { text: "see [Image 1] and [Image 2]", files: [image("a"), image("b")] };
  const mine = { text: "see [Image 1] and [Image 2] or [Image 3]", files: [image("a"), image("b"), image("c")] };
  const theirs = { text: "see and [Image 1]", files: [image("b")] };
  const both = mergeDrafts(base, mine, theirs);
  expect(both.files.map((file) => file.id)).toEqual(["b", "c"]);
  expect(both.text).toBe("see and [Image 1] or [Image 2]");
});

it("keeps the engine's id of a file, whichever side has it", () => {
  const both = mergeDrafts({ text: "", files: [image("a")] }, { text: "", files: [image("a", { uploadedId: "up" })] }, { text: "x", files: [image("a")] });
  expect(both.files[0]!.uploadedId).toBe("up");
});
