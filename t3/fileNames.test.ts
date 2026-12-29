// A file named in a reply reads in the Chat view as on the card: by the words written, so a path stays a path.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const patches = JSON.parse(readFileSync("t3/manifest.json", "utf8")).patches;
const put = (file: string): string => (patches[file]?.edits ?? []).map(([, to]: [string, string]) => to).join("\n");

it("names a file's chip by the words written, in code and in a link", () => {
  const page = put("apps/web/src/components/ChatMarkdown.tsx");
  expect(page).toContain("label={written || fileLinkLabel(");
  expect(page).toContain("undefined,\n        codeText.trim(),");
  expect(page).toContain("label.trim(),");
});

it("reads the same words in Find, so that what is counted is what is shown", () => {
  expect(put("packages/shared/src/threadFindText.ts")).toContain("labelText(node).trim()) || fileLinkLabel(");
  expect(put("apps/web/src/components/files/ChunkedMarkdown.tsx")).toContain("plainText(node).trim() || chipLabel(meta)");
});
