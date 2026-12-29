import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { contrast } from "../src/theme/colorMath";
import { readableOnDarkCode } from "./readableCode";

// The page's dark code colours that fell short, and the grounds they stand on: the page, a code block, a removed and an added line, a changed word on it.
const FAINT = { comment: "#737373", bracket: "#636363", function: "#9d6afb", keyword: "#ff678d", type: "#d568ea" };
const GROUNDS = ["#0e1016", "#1b1d23", "#1c181d", "#101b1c", "#0e3d30"];

it("writes dark code at 4.5:1 on every ground it stands on, comments still brighter than brackets", () => {
  for (const [what, color] of Object.entries(FAINT)) for (const ground of GROUNDS) expect(contrast(readableOnDarkCode(color), ground), `${what} on ${ground}`).toBeGreaterThanOrEqual(4.5);
  const [comment, bracket] = [FAINT.comment, FAINT.bracket].map((color) => contrast(readableOnDarkCode(color), "#000000"));
  expect(comment).toBeGreaterThan(bracket + 0.5);
});

it("leaves alone a colour that reads, and what is no hex colour", () => {
  for (const color of ["#ffd452", "#5ecc71", "#fafafaff", "inherit"]) expect(readableOnDarkCode(color)).toBe(color);
});

it("is what the page's dark code is drawn with", () => {
  const { patches } = JSON.parse(readFileSync("t3/manifest.json", "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
  const text = (file: string) => patches[file]?.edits.map(([, now]) => now).join("\n") ?? "";
  expect(text("apps/web/src/lib/readableSyntaxTheme.ts")).toContain('import { inAppHues, readableOnDarkCode } from "dp:code";');
  expect(text("apps/web/src/lib/diffRendering.ts")).toContain("dark: READABLE_DARK_THEME_NAME");
  expect(readFileSync("t3/vite.config.ts", "utf8")).toContain('source === "dp:code"');
});
