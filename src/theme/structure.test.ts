import { expect, it, vi } from "vitest";

// Slow under the load of the full suite: this file's tests get their own timeout.
vi.setConfig({ testTimeout: 30_000 });
import { BAR_GAP, LANE_TOP, TITLE_BAR_BOTTOM, TITLE_BAR_HEIGHT, TITLE_BAR_TOP, TOP_ROW_HEIGHT } from "@/shell/layout";
import { PALETTES, type ThemeChoice } from "@/app/theme";
import { frostsTerminals } from "@/nodes/terminal/frost";
import { readSource, sourceFiles } from "./cssBlocks";

const index = readSource("index.css");

it("binds Tailwind's dark variant to the dark theme, not to a fixed class", () => {
  expect(readSource("../index.html")).not.toMatch(/class="dark"/);
  expect(index).toContain('@custom-variant dark (&:where([data-theme="dark"], [data-theme="dark"] *));');
});

it("puts menus, popovers, lists, dialogs and toasts on opaque raised surfaces", () => {
  for (const slot of ["dropdown-menu-content", "dropdown-menu-sub-content", "popover-content", "select-content", "dialog-content"]) {
    expect(index).toContain(`[data-slot="${slot}"]`);
  }
  expect(index).toMatch(/\[data-slot="select-content"\] \{[^}]*background: var\(--dp-surface\)[^}]*border-radius: var\(--radius-lg\)/);
  expect(index).toMatch(/\[data-slot="dialog-content"\] \{[^}]*background: var\(--dp-surface\)[^}]*border-radius: var\(--radius-xl\)/);
  expect(index).toMatch(/\[data-sonner-toast\]\[data-styled="true"\] \{[^}]*background: var\(--dp-surface\)[^}]*border-radius: var\(--radius-lg\)/);
  // The veil under a dialog stays, flat: nothing behind it is blurred.
  expect(index).toMatch(/\[data-slot="dialog-overlay"\] \{\s*background: var\(--dp-scrim\);\s*\}/);
});

/** The wheel's glass (src/radial): the panes' own blur, so the Frost slider moves it with the bars. */
const DIAL_GLASS = /:root\[data-palette\] \.dp-dial-glass \{\s*-webkit-backdrop-filter: var\(--dp-glass-blur\);\s*backdrop-filter: var\(--dp-glass-blur\);\s*\}/;
/** The glass chrome's rules (index.css), the user's other choice, worn in every palette: each keyed on the palette the root always carries. */
const GLASS_CHROME = /:root\[data-palette\][^{]*\{[^}]*\}/g;
/**
 * Frosted terminals' rules (index.css): keyed on the root's data-terminal-frost, which their one gate writes
 * (src/nodes/terminal/frost.ts), in every palette (theme.test.ts writes the attribute, below the gate).
 */
const TERMINAL_FROST = /:root\[data-terminal-frost\][^{]*\{[^}]*\}/g;
/** The one other place that draws the glass's pane: Settings › Background's preview of the background. */
const GLASS_PREVIEW = "settings/sections/BackgroundSection.tsx";
/**
 * Those that write the glass's tokens, never a rule: the module that works them out (Frost, Opacity, the lifted inks), the
 * first paint that sets them before the app loads, and what hands them to the chat page, which is a document of its own.
 */
const GLASS_WRITERS = ["theme/glass.ts", "../public/first-paint.js", "chat/client/colours.ts"];

it("blurs nothing but the radial dial's glass, the glass chrome's panes and the frosted terminals, and has no transparency switch: every other surface of the app is opaque", () => {
  const files: Record<string, string> = { ...sourceFiles(), "../public/first-paint.js": readSource("../public/first-paint.js") };
  expect(files["index.css"]).toMatch(DIAL_GLASS);
  expect(files["index.css"]).toMatch(GLASS_CHROME);
  expect(files["index.css"]).toMatch(TERMINAL_FROST);
  // No palette-scoped glass rule is left: the chrome is every palette's.
  expect(files["index.css"]).not.toMatch(/data-palette="/);
  // The frosted terminals' gate holds in every palette.
  expect((Object.keys(PALETTES) as ThemeChoice[]).filter(frostsTerminals)).toEqual(Object.keys(PALETTES));
  for (const [file, text] of Object.entries(files)) {
    if (file === GLASS_PREVIEW || GLASS_WRITERS.includes(file)) continue;
    const code = /\.css$/.test(file) ? text.replace(/\/\*[\s\S]*?\*\//g, "") : text;
    const rest = file === "index.css" ? code.replace(DIAL_GLASS, "").replace(GLASS_CHROME, "").replace(TERMINAL_FROST, "") : code;
    // tokens.css declares the glass's tokens (each palette's, and the shared sliders' defaults), never a filter of its own.
    const banned = file === "theme/tokens.css" ? /backdrop-filter|backdrop-blur|data-transparency|prefers-reduced-transparency|--dp-blur|--dp-head\b|setTransparency/ : /backdrop-filter|backdrop-blur|data-transparency|prefers-reduced-transparency|--dp-blur|--dp-glass|--dp-head\b|setTransparency/;
    expect(rest, file).not.toMatch(banned);
  }
  // The preview wears the palette's own tokens, nothing of its own.
  expect(files[GLASS_PREVIEW]).toContain('backdropFilter: "var(--dp-glass-blur)"');
  // The writers draw nothing themselves: no backdrop filter of their own.
  for (const file of GLASS_WRITERS) expect(files[file], file).not.toMatch(/backdrop-filter|backdrop-blur|data-transparency|prefers-reduced-transparency|setTransparency/);
  // Only the live dial's disc wears it: no wedge, no hub, nothing in the preview.
  const wearers = Object.entries(files).filter(([file, text]) => file !== "index.css" && /(?<![-\w])dp-dial-glass\b/.test(text)).map(([file]) => file);
  expect(wearers.sort()).toEqual(["radial/RadialMenu.tsx"]);
});

it("keeps no rule for Excalidraw's left menu: SelectionPanel replaces its properties panel, and nothing renders the old one", () => {
  expect(readSource("theme/excalidraw.css")).not.toContain("App-menu__left");
});

it("leaves nothing at the top of the canvas but the bars: no top toast, no banner under the tabs", () => {
  const sources = sourceFiles();
  for (const [file, text] of Object.entries(sources)) {
    // Any top corner or the top centre, as an option (`position: "top-…"`) or a prop (`position="top-…"`).
    expect(/position(: |=)"top-/.test(text), `${file}: a toast at the top`).toBe(false);
    expect(/\btop-16\b/.test(text), `${file} : title bar at 64 px, under the tabs`).toBe(false);
  }
});

it("draws the bottom row and its command bar in dense glass: they carry text over dark terminals", () => {
  for (const file of ["shell/CommandBar.tsx", "shell/GitChip.tsx", "shell/ZoomControl.tsx", "shell/WaitingNotice.tsx"]) {
    expect(readSource(file), file).toMatch(/dp-glass-strong/);
    expect(readSource(file), `${file} : light glass under text`).not.toMatch(/dp-glass(?!-strong)\b/);
  }
  expect(readSource("shell/CommandBar.tsx")).toContain("w-[680px]");
  expect(readSource("shell/messages.ts")).toContain('placeholder: "Message agents"');
});

it("rounds the composer on the scale: the bar a floating panel (16), Send and the field controls (8)", () => {
  // 16 = Send's 8 + the bar's 8 of padding: the corners nest.
  expect(readSource("shell/CommandBar.tsx")).toMatch(/data-command-bar className="[^"]*\brounded-xl\b/);
  const input = readSource("agents/CommandInput.tsx");
  const send = input.slice(input.indexOf("<ComposerPrimitive.Send"), input.indexOf("</ComposerPrimitive.Send>"));
  expect(send).toMatch(/rounded-(\[8px\]|md)/);
  expect(input, "the old odd radius").not.toContain("rounded-[10px]");
});

it("keeps nothing of the habillage shell", () => {
  const files = sourceFiles();
  for (const gone of ["shell/TopBar.tsx", "shell/DragStrip.tsx", "shell/LeftRail.tsx", "shell/RightRail.tsx", "shell/ActionChips.tsx", "shell/LiveCount.tsx", "shell/ui.tsx", "fleet/FleetPanel.tsx"]) {
    expect(files[gone], gone).toBeUndefined();
  }
  for (const [file, text] of Object.entries(files)) {
    expect(/\bov-chip\b|PillButton|ChipButton|RoundButton|fleetOpen|WindowCorner/.test(text), file).toBe(false);
  }
});

it("floats one bar at the top, the tabs in it: 52 px from the window's top to its foot, its panels hung 6 px under it", () => {
  expect([TITLE_BAR_TOP, TITLE_BAR_HEIGHT, TITLE_BAR_BOTTOM, TOP_ROW_HEIGHT, BAR_GAP, LANE_TOP]).toEqual([10, 42, 52, 52, 6, 58]);
  expect(readSource("shell/ProjectView.tsx")).toContain("tabs={<WorkspaceTabs />}");
});

it("out-ranks sonner's own injected style, which comes later in a release build", () => {
  expect(index).toMatch(/\[data-sonner-toaster\] \[data-sonner-toast\]\[data-styled="true"\] \{[^}]*var\(--dp-shadow\)/);
});

it("starts the placement and link layers under the bars, and truncates a long branch name", () => {
  for (const file of ["agents/LinkMode.tsx", "agents/PlacementGhost.tsx"]) {
    const text = readSource(file);
    expect(text, file).not.toMatch(/fixed inset-0 z-40/);
    expect(text, file).toContain("top: TOP_ROW_HEIGHT");
  }
  // Truncated, and capped shorter where the centred command bar comes close (P2 #35).
  expect(readSource("shell/GitChip.tsx")).toMatch(/max-w-20 truncate min-\[1150px\]:max-w-\[150px\]/);
});
