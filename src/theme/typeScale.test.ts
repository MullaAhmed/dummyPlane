import { expect, it, vi } from "vitest";
import { cn } from "@/lib/utils";

// Slow under the load of the full suite: this file's tests get their own timeout.
vi.setConfig({ testTimeout: 30_000 });
import { cssBlock, readSource, sourceFiles } from "./cssBlocks";

/** The interface's 13 px step, as components write it. */
const UI = "text-(length:--text-ui)";

/**
 * Files other agents are rewriting right now: they may still carry `text-[13px]`
 * until their owner moves them to the step. Allowed, not required: drop a name
 * once its file is clean.
 */
const PENDING = new Set<string>([]);

it("names 13 px as a step of the type scale, between text-xs and text-sm", () => {
  expect(cssBlock(readSource("index.css"), "@theme inline")["--text-ui"]).toBe("13px");
});

it("survives cn beside a text colour and replaces another size, where the bare text-ui would be dropped", () => {
  for (const ink of ["text-dp-text", "text-dp-text-2", "text-dp-text-3", "text-dp-on-role"]) {
    expect(cn(UI, ink)).toBe(`${UI} ${ink}`);
    expect(cn(ink, UI)).toBe(`${ink} ${UI}`);
  }
  // A font size: it replaces the component's own, at every breakpoint.
  expect(cn("text-sm", UI)).toBe(UI);
  expect(cn("text-base md:text-sm", UI, `md:${UI}`)).toBe(`${UI} md:${UI}`);
  // Why the step is not written `text-ui`: cn merges like tailwind-merge, which reads it as a colour.
  expect(cn("text-ui text-dp-text"), "cn now keeps text-ui: the bare name may replace the arbitrary form").toBe("text-dp-text");
});

it("sizes text on the scale: no arbitrary pixel size (nothing under 12 px), and never the bare text-ui", () => {
  for (const [file, text] of Object.entries(sourceFiles())) {
    // index.css defines the step and explains the trap in words.
    if (file !== "index.css") expect(/(?<![-\w])text-ui\b/.test(text), `${file}: cn drops text-ui, write ${UI}`).toBe(false);
    if (PENDING.has(file)) continue;
    expect(text.match(/\btext-\[\d+(\.\d+)?px\]/g) ?? [], `${file}: an arbitrary font size`).toEqual([]);
  }
});

it("keeps inline code, bold and the notes graph's labels on the scale: 12 px, 600, 12 px (audit 3 F-35)", () => {
  const markdown = readSource("studio/markdown.tsx");
  // Inline code was 0.9 em of the body (12.6 px at 14), bold the browser's 700.
  expect(markdown).toContain('className="rounded-sm bg-dp-field px-1 font-mono text-xs"');
  expect(markdown).toContain('<strong key={k} className="font-semibold">');
  expect(readSource("notes/NoteGraph.tsx")).toMatch(/fontSize=\{12 \/ view\.scale\}/);
});

it("writes no size as an em or a fraction, and no weight above 600, in any component", () => {
  for (const [file, text] of Object.entries(sourceFiles())) {
    expect(text.match(/\btext-\[[\d.]+(em|rem)\]/g) ?? [], `${file}: a font size off the scale`).toEqual([]);
    expect(text.match(/fontSize=\{\d+\.\d+/g) ?? [], `${file}: a fractional font size`).toEqual([]);
    expect(text.match(/(?<![\w-])font-(bold|extrabold|black)\b/g) ?? [], `${file}: a weight above 600`).toEqual([]);
  }
});

it("shows a select's whole value or an ellipsis, sets a dialog's Cancel at the primary's size, and keeps mono for figures (audit 3 F-37)", () => {
  // A flex value cannot take an ellipsis, and line-clamp does not clamp one: the value is a block that truncates.
  const trigger = /data-slot="select-trigger"[\s\S]*?className=\{cn\(\s*"([^"]*)"/.exec(readSource("components/ui/select.tsx"))![1].split(/\s+/);
  expect(trigger).toEqual(expect.arrayContaining(["*:data-[slot=select-value]:block", "*:data-[slot=select-value]:min-w-0", "*:data-[slot=select-value]:truncate"]));
  expect(trigger).not.toContain("*:data-[slot=select-value]:line-clamp-1");
  expect(trigger).not.toContain("*:data-[slot=select-value]:flex");
  // The way out is never larger than the answer: Cancel and the accent button both take the UI step.
  const buttons = readSource("shell/buttons.tsx");
  expect(/export function QuietButton[\s\S]*?cn\("([^"]*)"/.exec(buttons)![1]).toContain(UI);
  expect(/export function AccentButton[\s\S]*?cn\(\s*"([^"]*)"/.exec(buttons)![1]).toContain(UI);
  // Permissions: three short words, the detail in the hint under them.
  expect(readSource("canvas/messages.ts")).toContain('permissions: { ask: "Ask first", edits: "Edit files", work: "Edit and run" }');
  // Mono holds figures: a group's counts and the lane's durations split digits from words, a model name and "diff" are sans.
  const figures = readSource("components/Figures.tsx");
  expect(figures).toContain("font-mono tabular-nums");
  for (const file of ["canvas/overlay/GroupLabels.tsx", "agents/AgentsPanel.tsx"]) expect(readSource(file), file).toContain("<Figures text=");
  expect(readSource("canvas/overlay/GroupLabels.tsx")).not.toMatch(/font-mono text-dp-text-2">\s*\{summaryParts/);
  expect(readSource("agents/AgentsPanel.tsx")).toMatch(/w-12 shrink-0 text-right text-xs whitespace-nowrap/);
  // The team's model column (mission/AgentRow.tsx): sans, in the quiet ink (a model name is not a figure); its steps and time are the mono ones.
  const rows = readSource("mission/AgentRow.tsx");
  const model = /<span data-member-model className=([^>]*)>\s*\{modelOf\(member, nodes, t\)\}\s*<\/span>/.exec(rows)![1];
  expect(model).toContain("truncate");
  expect(model).toContain("text-dp-text-3");
  expect(model).not.toContain("font-mono");
  for (const source of [rows, readSource("mission/MissionPanel.tsx")]) expect(source).not.toMatch(/font-mono[^"]*"[^>]*>\s*\{t\.diff\}/);
});

it("reads at 13 px where a person reads a sentence, and keeps 12 for meta: the primitives and the lists (audit 3 F-39, D-1a and D-1b)", () => {
  const UI13 = "text-(length:--text-ui)";
  // The primitives a description, a hint, a next step and a field are drawn from.
  expect(readSource("settings/parts.tsx")).toContain(`export const SETTING_HINT = "${UI13} leading-5 text-pretty text-dp-text-2";`);
  expect(readSource("components/ui/sonner.tsx")).toMatch(new RegExp(`description: "${UI13.replace(/[()]/g, "\\$&")} leading-5 [^"]*text-dp-text-2[ "]`));
  // Who changed the thing a toast names is its second line: meta.
  expect(readSource("agents/newsToast.tsx")).toContain('const META = "text-xs! leading-4! ');
  expect(readSource("components/InlineProblem.tsx")).toContain(`<p className="${UI13} leading-5 text-dp-text-2">{next}</p>`);
  for (const file of ["components/ui/input.tsx", "components/ui/textarea.tsx", "components/ui/select.tsx"]) {
    const classes = readSource(file);
    expect(classes, `${file}: a field's value at the UI step`).toContain(UI13);
    expect(classes, `${file}: no 14 px value`).not.toMatch(/(?<![\w:-])text-sm(?![\w-])[^"]*text-dp-text /);
  }
  // Lists and tabs at 13 in every window; the 28 px rows hold it.
  expect(readSource("review/ReviewPanel.tsx")).toMatch(new RegExp(`const ROW =\\s*"flex h-7 w-full items-center gap-2 px-3 text-left ${UI13.replace(/[()]/g, "\\$&")} `));
  expect(readSource("git/GitWindow.tsx")).toContain(`"group flex h-7 items-center gap-2 px-3 ${UI13} text-dp-text-2 hover:bg-dp-hover"`);
  expect(readSource("git/HistoryTab.tsx")).toContain(`className="flex h-7 items-center gap-2 pr-3 pl-2 ${UI13}"`);
  expect(readSource("studio/CodeWorkspace.tsx")).toContain(`"flex h-7 w-full items-center gap-1 pr-2 text-left ${UI13} text-dp-text-2`);
  // The notes' rows are the shared row of a side list, at the UI step.
  expect(readSource("notes/NotesWorkspace.tsx")).toContain("<ListRow");
  expect(readSource("settings/parts.tsx")).toContain(`rounded-md px-2 text-left ${UI13} outline-none`);
  expect(/const SOFT =\s*"([^"]*)"/.exec(readSource("components/PanelTabs.tsx"))![1]).toContain(UI13);
  // Code: 13 in the editor, 12 in a diff and a preview.
  expect(readSource("studio/CodeEditor.tsx")).toContain('fontSize: "13px"');
  expect(readSource("git/GitDiff.tsx")).toContain('overflow-auto font-mono text-xs leading-normal');
  expect(readSource("review/ReviewPanel.tsx")).toContain('overflow-auto font-mono text-xs leading-normal');
  // The design system writes the roles down.
  const doc = readSource("../docs/design-system.md");
  for (const word of ["Reading text", "13px (`text-(length:--text-ui) leading-5`", "Rows and meta are 12px", "Lists, tabs, inputs and selects are 13px", "Code is 12px in a diff"]) expect(doc, word).toContain(word);
});
