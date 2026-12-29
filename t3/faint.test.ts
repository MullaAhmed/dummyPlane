import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { blend, contrast } from "../src/theme/colorMath";
import { cssBlock, readSource } from "../src/theme/cssBlocks";
import { clientColours } from "../src/chat/client/colours";

// What the Chat view's page draws too faint on dummyPlane's grounds, set right in ./cohesive.css and by patches of its colours.
const css = readFileSync("t3/cohesive.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const { patches } = JSON.parse(readFileSync("t3/manifest.json", "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
const now = (file: string) => patches[`apps/web/src/components/${file}`]?.edits.map(([, text]) => text).join("\n") ?? "";
const calm = cssBlock(readSource("theme/tokens.css"), ':root[data-palette="calm"]');
const [ink, canvas] = [calm["--dp-text"], calm["--dp-canvas"]];
/** The share of its own colour a mix toward the ink keeps, as the rule for `name` writes it. */
const share = (name: string, of: string) => Number(new RegExp(`${name}: color-mix\\(in srgb, var\\(${of}\\) (\\d+)%, var\\(--foreground\\)\\);`).exec(css)?.[1]) / 100;

it("draws the message field's edge in the role that holds 3:1 in every theme", () => {
  const kept = Number(/\[data-slot="composer-shell"\] \{\s*--chat-composer-contrast-outline: color-mix\(in srgb, var\(--app-theme-input\) (\d+)%, var\(--foreground\)\);/.exec(css)?.[1]) / 100;
  expect(clientColours((name) => name)["--app-theme-input"]).toBe("--dp-field-edge");
  for (const theme of [calm, cssBlock(readSource("theme/tokens.css"), ':root, :root[data-palette="expressive"]')]) {
    // The app's edge is the ink at an alpha; mixed with the ink, the ink at a higher one.
    const alpha = Number(/([\d.]+)\)$/.exec(theme["--dp-field-edge"])![1]);
    for (const ground of [theme["--dp-canvas"], theme["--dp-surface"]]) expect(contrast(blend(ground, theme["--dp-text"], alpha * kept + 1 - kept), ground)).toBeGreaterThanOrEqual(3);
  }
});

it("writes Done, the count of lines changed and a diff's line numbers at 4.5:1 in the light theme", () => {
  // The page's green and its diff's two colours; the grounds measured: a selected row, an added line's gutter, a removed one's.
  expect(contrast(blend(ink, "#007a55", share("--success-foreground", "--color-emerald-700")), "#d1cfba")).toBeGreaterThanOrEqual(4.5);
  expect(contrast(blend(ink, "#007a55", share("--diff-addition-foreground", "--color-emerald-700")), canvas)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(blend(ink, "#18a46c", share("--diffs-fg-number-addition-override", "--diff-addition")), "#e0e1c7")).toBeGreaterThanOrEqual(4.5);
  expect(contrast(blend(ink, "#d52c36", share("--diffs-fg-number-deletion-override", "--diff-deletion")), "#e9d9c2")).toBeGreaterThanOrEqual(4.5);
});

it("writes the lines left out of a diff at 4.5:1", () => {
  const text = now("diffs/StyledDiffCodeView.tsx");
  const kept = [...text.matchAll(/var\(--code-foreground\) (\d+)%/g)].map((found) => Number(found[1]) / 100);
  expect(kept).toHaveLength(2);
  for (const part of kept) expect(contrast(blend(canvas, ink, part), "#e7dec7")).toBeGreaterThanOrEqual(4.5);
});

it("writes a question's choices in full, darker than what explains them, and Stop in the ink with its word", () => {
  expect(now("chat/ComposerPendingUserInputPanel.tsx")).toContain('"text-foreground hover:bg-muted/30"');
  // The card's quiet button: its ink on a faint fill, no red square whose mark faded.
  const stop = now("chat/ComposerPrimaryActions.tsx");
  expect(stop).toMatch(/data-dp-stop=""[\s\S]*bg-foreground\/5 [\s\S]*text-foreground /);
  expect(stop).toContain('{stopPhase === "pending" ? "Stopping…" : "Stop"}');
  expect(stop).not.toContain("bg-destructive/90");
});

it("writes small words in full, never faded: a project's initials, When, where a chat works, an empty list", () => {
  expect(now("ProjectMonogram.tsx")).toContain('fill="var(--foreground)"');
  for (const file of ["settings/KeybindingsSettings.tsx", "BranchToolbar.tsx", "BranchToolbarEnvModeSelector.tsx", "BranchToolbarEnvironmentSelector.tsx", "Sidebar.tsx"]) {
    const before = patches[`apps/web/src/components/${file}`]?.edits.filter(([was]) => /text-(muted-)?foreground\/\d0/.test(was)) ?? [];
    expect(before.length, file).toBeGreaterThan(0);
    for (const [, text] of before) expect(text, file).not.toMatch(/text-(muted-)?foreground\/[67]0/);
  }
});
