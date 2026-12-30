// An error notice of the Chat view's says what a card's failed turn would: the app's words, the raw text behind Details.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const put: string = JSON.parse(readFileSync("t3/manifest.json", "utf8")).patches["apps/web/src/components/ui/toast.tsx"].edits.map(([, to]: [string, string]) => to).join("\n");

it("never shows an error's own text as it came: it stands behind Details", () => {
  const branch = put.slice(put.indexOf('toastType === "error" && typeof toastDescription === "string"'), put.indexOf("if (!expandableContent) {"));
  expect(branch).toContain('<ToastExpandableSection labels={{ expand: "Details", collapse: "Details" }}>');
  // The only place the raw text is written is inside the section.
  expect(branch.match(/\{toastDescription\}/g)).toHaveLength(1);
  expect(branch.indexOf("{toastDescription}")).toBeGreaterThan(branch.indexOf("<ToastExpandableSection"));
});

it("says a known error in the app's words, what it is and what to do", () => {
  expect(put).toContain("errorShown?.(toastDescription)");
  expect(put).toContain("{shown.label}. {shown.next}");
  expect(put).toContain("shown?.known ?");
});
