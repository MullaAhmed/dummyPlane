import { describe, expect, it, vi } from "vitest";

// Slow under the load of the full suite: this file's tests get their own timeout.
vi.setConfig({ testTimeout: 30_000 });
import { blend, contrast, oklabDistance } from "./colorMath";
import { cssBlock, readSource, sourceFiles } from "./cssBlocks";
import { displayColorFor } from "./sceneColors";
import { PALETTES as SCHEMES, type ThemeChoice } from "@/app/theme";
import { GROUND_TOKENS, PROGRESS_TOKEN, TEXT_TOKENS, TONES, TONE_FILL, TONE_SOFT_ALPHA, TONE_TOKEN } from "@/openui/tones";
import { TEXT_SCHEMES } from "./textInk";
import { TOAST_CLASSES, TOAST_TONES } from "@/components/ui/sonner";
import { DEFAULT_GLASS_FROST, DEFAULT_GLASS_OPACITY, GLASS_OPACITY_MIN, GLASS_SCHEMES, LIFTED_ROLES, MARK_TOKENS, OPACITY_STEPS, hex, paletteLook, terminalOpacityFor } from "./glass";

const tokens = readSource("theme/tokens.css");

const PALETTES = {
  calm: ':root[data-palette="calm"]',
  // Its opaque grounds: what a surface reads as outside a pane. The panes are measured over each background at the end.
  expressive: ':root, :root[data-palette="expressive"]',
};

it("writes on role colors with one dark ink, the same in every palette", () => {
  // Role colors do not change with the palette; the canvas colors would read at 2:1 on them.
  for (const selector of Object.values(PALETTES)) {
    expect(cssBlock(tokens, selector)["--dp-on-role"]).toBe("#1F1E1D");
  }
});

it("keeps text readable at WCAG AA (4.5:1) on the canvas, the surfaces and the cards, in each palette", () => {
  for (const [palette, selector] of Object.entries(PALETTES)) {
    const t = cssBlock(tokens, selector);
    for (const ink of ["--dp-text", "--dp-text-2", "--dp-text-3"]) {
      for (const bg of ["--dp-canvas", "--dp-surface", "--dp-card"]) {
        expect(contrast(t[ink], t[bg]), `${palette} ${ink} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  }
});

it("writes on the accent at 4.5:1, and reads the accent as text through its ink variant", () => {
  for (const [palette, selector] of Object.entries(PALETTES)) {
    const t = cssBlock(tokens, selector);
    expect(contrast(t["--dp-on-accent"], t["--dp-accent"]), `${palette} on-accent on accent`).toBeGreaterThanOrEqual(4.5);
    for (const bg of ["--dp-canvas", "--dp-surface", "--dp-card"]) {
      expect(contrast(t["--dp-accent-ink"], t[bg]), `${palette} accent-ink on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
  }
});

it("reads on the radial wheel, the panes' own glass, over anything, at every Opacity, plain or over a picture", () => {
  const shared = cssBlock(tokens, ":root");
  for (const [palette, selector] of Object.entries(PALETTES)) {
    const t = { ...shared, ...cssBlock(tokens, selector) };
    const scheme = GLASS_SCHEMES[palette as ThemeChoice];
    const share = (name: string) => parseFloat(t[name]) / 100;
    for (const plain of [true, false]) {
      for (const opacity of OPACITY_STEPS) {
        const vars = paletteLook(palette as ThemeChoice, DEFAULT_GLASS_FROST, opacity, plain).vars;
        // What index.css lays: the pane, the hold (the pane's opaque reading, thin), then a state's further hold and its veil.
        const states = (ground: string) => {
          const rest = blend(blend(ground, hex(scheme.pane), opacity), vars["--dp-glass-solid"], share("--dp-dial-hold"));
          const more = blend(rest, vars["--dp-glass-solid"], share("--dp-dial-hold-more"));
          return { rest, off: more, lit: blend(more, scheme.ink, share("--dp-dial-veil")), danger: blend(more, t["--dp-danger-mark"], share("--dp-dial-veil-danger")), held: blend(more, scheme.ink, share("--dp-dial-veil-held")) };
        };
        const where = `${palette} at ${opacity}${plain ? "" : " over a picture"}`;
        // The names and the hub's words, in the ink, over anything: black and white hold every other colour between them.
        for (const [name, ground] of Object.entries({ canvas: scheme.canvas, terminal: TEXT_SCHEMES[palette as ThemeChoice].terminal, black: "#000000", white: "#FFFFFF" })) {
          const on = states(ground);
          for (const state of ["rest", "lit", "danger"] as const) expect(contrast(scheme.ink, on[state]), `${where}: ${state} over ${name}`).toBeGreaterThanOrEqual(4.5);
        }
        // The quieter inks: a level's chevron and the hub's cross are icons, 3:1; a greyed name reads at 4.5:1 on the palette's
        // grounds, and never under 3:1 over a terminal.
        for (const [name, ground, words] of [["canvas", scheme.canvas, 4.5], ["surface", t["--dp-surface"], 4.5], ["terminal", TEXT_SCHEMES[palette as ThemeChoice].terminal, 3]] as const) {
          const on = states(ground);
          expect(contrast(vars["--dp-text-2"], on.rest), `${where}: a chevron over the ${name}`).toBeGreaterThanOrEqual(3);
          expect(contrast(vars["--dp-text-3"], on.off), `${where}: greyed over the ${name}`).toBeGreaterThanOrEqual(words);
          expect(contrast(vars["--dp-text-2"], on.held), `${where}: greyed and pointed at over the ${name}`).toBeGreaterThanOrEqual(words);
        }
      }
    }
    // And it is the bars' glass: the hold is a thin wash, not a second pane.
    expect(share("--dp-dial-hold"), palette).toBeLessThanOrEqual(0.3);
  }
});

it("keeps the functional colors (wait, ok, danger) readable as text on the canvas", () => {
  for (const [palette, selector] of Object.entries(PALETTES)) {
    const t = cssBlock(tokens, selector);
    for (const role of ["--dp-wait", "--dp-ok", "--dp-danger"]) {
      expect(contrast(t[role], t["--dp-canvas"]), `${palette} ${role} on canvas`).toBeGreaterThanOrEqual(4.5);
    }
  }
});

it("never inks with the canvas color, nor with an agent's raw tint", () => {
  for (const [file, text] of Object.entries(sourceFiles())) {
    expect(/text-dp-canvas/.test(text), `${file} : texte couleur du canvas`).toBe(false);
    expect(/color:\s*(meta|AGENTS\[[^\]]+\])\.tint\b/.test(text), `${file} : teinte brute en couleur de texte`).toBe(false);
  }
});

/** An `rgba(r,g,b,a)` token over an opaque ground, composited as the browser does. */
function over(ground: string, value: string): string {
  const m = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/.exec(value);
  if (!m) throw new Error(`not an rgba token: ${value}`);
  const top = "#" + m.slice(1, 4).map((v) => Number(v).toString(16).padStart(2, "0")).join("");
  return blend(ground, top, Number(m[4]));
}

/** The value of a `var(--dp-…)` in `t`, or the hex itself. */
const resolve = (t: Record<string, string>, value: string) => t[/^var\((--dp-[\w-]+)\)$/.exec(value)?.[1] ?? ""] ?? value;

describe("a control's own boundary reaches 3:1, where a divider's hairline does not (P2-24)", () => {
  it("composites like the audit measured: the hairline 1.18-1.25:1 on the surface", () => {
    for (const [palette, selector] of Object.entries(PALETTES)) {
      const t = cssBlock(tokens, selector);
      const ratio = contrast(over(t["--dp-surface"], t["--dp-line"]), t["--dp-surface"]);
      expect(ratio, `${palette} line on surface`).toBeGreaterThan(1.1);
      expect(ratio, `${palette} line on surface`).toBeLessThan(1.3);
    }
  });

  it("draws --dp-line-strong at 3:1 or more on every ground a field sits on, the selection's tint included", () => {
    expect(cssBlock(readSource("index.css"), "@theme inline")["--color-dp-line-strong"]).toBe("var(--dp-line-strong)");
    for (const [palette, selector] of Object.entries(PALETTES)) {
      const t = cssBlock(tokens, selector);
      const grounds: Record<string, string> = { canvas: t["--dp-canvas"], surface: t["--dp-surface"], card: t["--dp-card"], head: t["--dp-terminal-head"] };
      grounds.tint = over(t["--dp-surface"], t["--dp-accent-soft"]);
      for (const [ground, hex] of Object.entries(grounds)) {
        expect(contrast(over(hex, t["--dp-line-strong"]), hex), `${palette} line-strong on the ${ground}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("draws a field's edge, over its fill, at 3:1 and no more than 3.4:1 on every ground a field sits on, and a clear step stronger under the pointer", () => {
    for (const [palette, selector] of Object.entries(PALETTES)) {
      const t = cssBlock(tokens, selector);
      for (const ground of ["--dp-canvas", "--dp-surface", "--dp-card", "--dp-terminal-head"]) {
        const at = (edge: string) => contrast(over(over(t[ground], t["--dp-field"]), t[edge]), t[ground]);
        expect(at("--dp-field-edge"), `${palette} on ${ground}`).toBeGreaterThanOrEqual(3);
        expect(at("--dp-field-edge"), `${palette} on ${ground}`).toBeLessThanOrEqual(3.4);
        expect(at("--dp-field-edge-hover"), `${palette} pointed at, on ${ground}`).toBeGreaterThanOrEqual(at("--dp-field-edge") + 1);
      }
    }
  });

  it("bounds every field with that one edge: the primitives, the message field, the folder boxes, the editor's search; no field writes a look of its own", () => {
    for (const [file, slot] of [["components/ui/input.tsx", "input"], ["components/ui/textarea.tsx", "textarea"], ["components/ui/select.tsx", "select-trigger"]]) {
      const text = readSource(file);
      const classes = /"([^"]*)"/.exec(text.slice(text.indexOf("className", text.indexOf(`data-slot="${slot}"`))))![1];
      expect(classes.split(/\s+/), file).toEqual(expect.arrayContaining(["border-dp-field-edge", "bg-dp-field", "hover:border-dp-field-edge-hover", "hover:bg-dp-hover", "focus-visible:ring-2"]));
      expect(classes, file).not.toMatch(/(?:^|\s)border-dp-line(-strong)?(?=\s|$)/);
    }
    expect(readSource("chat/ChatComposer.tsx")).toMatch(/rounded-lg border border-dp-field-edge bg-dp-field [^"]*hover:border-dp-field-edge-hover/);
    expect(readSource("canvas/TerminalEdit.tsx")).toContain("rounded-md border border-dp-field-edge bg-dp-field pr-px");
    expect(readSource("agents/LaunchFolderBar.tsx")).toMatch(/data-launch-folder-box className="[^"]*border-dp-field-edge bg-dp-field/);
    expect(readSource("studio/CodeEditor.tsx")).toContain('".cm-textfield": { backgroundColor: "var(--dp-field)", border: "1px solid var(--dp-field-edge)"');
    // The looks they had: a hairline that turned to the control's boundary under the pointer.
    for (const [file, text] of Object.entries(sourceFiles())) expect(text, file).not.toMatch(/hover:border-dp-line-strong|FIELD_LOOK/);
  });
});

describe("what floats over the rest has one edge, in every palette (card 20; the user, 2026-12-25: about 1.7:1 with its shadow)", () => {
  const DARK = Object.entries(PALETTES).filter(([palette]) => SCHEMES[palette as ThemeChoice].scheme === "dark");
  const bare = readSource("index.css").replace(/\/\*[\s\S]*?\*\//g, "");
  /** What floats: the primitives' slots, the panels and the notices by name, and the class a component's own list wears. */
  const FLOATS = [
    ...["dropdown-menu-content", "dropdown-menu-sub-content", "popover-content", "select-content", "dialog-content"].map((slot) => `[data-slot="${slot}"]`),
    ...["[data-agents-panel]", "[data-selection-panel]", "[data-palette-backdrop] > .dp-glass-strong", "[data-waiting-notice]", "[data-decision-toast]", "[data-resume-toast]", ".dp-float"],
    '[data-sonner-toaster] [data-sonner-toast][data-styled="true"]',
  ];

  it("draws the edge and the shadow of every one of them in one rule each, whatever the palette", () => {
    const edges = [...bare.matchAll(/([^{}]+)\{\s*border-color:\s*var\(--dp-float-edge\);\s*\}/g)];
    expect(edges, "one rule draws the edge").toHaveLength(1);
    const shadows = [...bare.matchAll(/([^{}]+)\{\s*--dp-shadow: var\(--dp-glass-light\), var\(--dp-glass-shadow\);\s*--dp-float-shadow: var\(--dp-glass-light\), var\(--dp-glass-shadow\);\s*\}/g)];
    expect(shadows, "one rule draws the shadow").toHaveLength(1);
    for (const [, selector] of [...edges, ...shadows]) {
      for (const float of FLOATS) expect(selector.replace(/\s+/g, " "), float).toContain(float);
      expect(selector).toContain(":root[data-palette]");
      expect(selector).not.toContain("data-theme");
    }
    // After what a pane holds, whose shadows are none: a list opened inside a pane keeps its own.
    expect(bare.indexOf(shadows[0][0])).toBeGreaterThan(bare.indexOf("--dp-shadow: 0 0 #0000;"));
    // A failure alone is edged stronger, in the dark palettes: told from news at a glance.
    expect(bare).toMatch(/:root\[data-theme="dark"\] \[data-sonner-toaster\] \[data-sonner-toast\]\[data-styled="true"\]\[data-type="error"\] \{\s*border-color: var\(--dp-line-strong\);\s*\}/);
    // Each names what it says it is.
    const wears: [string, string][] = [
      ["agents/AgentsPanel.tsx", "data-agents-panel"],
      ["canvas/SelectionPanel.tsx", "data-selection-panel"],
      ["commands/Palette.tsx", "data-palette-backdrop"],
      ["shell/WaitingNotice.tsx", "data-waiting-notice"],
      ["shell/DecisionToast.tsx", "data-decision-toast"],
      ["agents/ResumeAllToast.tsx", "data-resume-toast"],
      ["agents/CommandInput.tsx", "dp-float"],
      ["agents/LinkMode.tsx", "dp-float"],
      ["chat/CommandMenu.tsx", "dp-float"],
      ["studio/GoToLine.tsx", "dp-float"],
    ];
    for (const [file, mark] of wears) expect(readSource(file), file).toContain(mark);
  });

  it("is written by hand nowhere: no component mixes an edge of its own", () => {
    for (const [file, text] of Object.entries(sourceFiles())) {
      if (!file.endsWith(".tsx")) continue;
      expect(text, file).not.toMatch(/border-\[color-mix[^\]]*--dp-line-strong/);
    }
  });

  it("reads about 1.7:1 against its own fill, and 1.5:1 or more against what it lies on: the canvas, a card, a terminal's head, the veiled ground", () => {
    for (const [palette, selector] of Object.entries(PALETTES)) {
      const t = cssBlock(tokens, selector);
      // A border is painted over its own element's fill (background-clip: border-box).
      const edge = over(t["--dp-surface"], t["--dp-float-edge"]);
      expect(contrast(edge, t["--dp-surface"]), `${palette} against its fill`).toBeGreaterThanOrEqual(1.65);
      expect(contrast(edge, t["--dp-surface"]), `${palette} against its fill`).toBeLessThanOrEqual(1.85);
      const grounds: Record<string, string> = { canvas: t["--dp-canvas"], card: t["--dp-card"], head: t["--dp-terminal-head"], ...(SCHEMES[palette as ThemeChoice].scheme === "dark" ? { veil: over(t["--dp-canvas"], t["--dp-scrim"]) } : {}) };
      for (const [ground, hex] of Object.entries(grounds)) expect(contrast(edge, hex), `${palette} against the ${ground}`).toBeGreaterThanOrEqual(1.5);
      // Quieter than a field's, stronger than a hairline.
      expect(contrast(edge, t["--dp-surface"])).toBeLessThan(contrast(over(t["--dp-surface"], t["--dp-field-edge"]), t["--dp-surface"]));
      expect(contrast(edge, t["--dp-surface"])).toBeGreaterThan(contrast(over(t["--dp-surface"], t["--dp-line"]), t["--dp-surface"]));
    }
  });

  it("measures what the hairline left: the edge under 1.5:1 against the fill, and the fill itself 1.09:1 to 1.15:1 from the dialog's veiled ground", () => {
    for (const [palette, selector] of DARK) {
      const t = cssBlock(tokens, selector);
      const veil = over(t["--dp-canvas"], t["--dp-scrim"]);
      expect(contrast(over(t["--dp-surface"], t["--dp-line"]), t["--dp-surface"]), `${palette} the hairline's edge`).toBeLessThan(1.5);
      expect(contrast(t["--dp-surface"], veil), `${palette} the dialog's fill against the veiled ground`).toBeLessThan(1.2);
    }
    // The audit's numbers: the expressive dialog stood 1.09:1 from the ground behind the veil (1.11:1 on Glass's cooler
    // surface, since Glass folded into it); the veil moves the canvas 1.03:1.
    const expressive = cssBlock(tokens, PALETTES.expressive);
    expect(contrast(expressive["--dp-surface"], over(expressive["--dp-canvas"], expressive["--dp-scrim"]))).toBeCloseTo(1.11, 2);
    expect(contrast(expressive["--dp-canvas"], over(expressive["--dp-canvas"], expressive["--dp-scrim"]))).toBeCloseTo(1.03, 2);
  });
});

describe("selected text is themed from the palette and stays readable (P2-26)", () => {
  it("writes the ink on the selection's tint at 4.5:1 on the canvas, the surfaces, the cards and a terminal's head, the tint still seen", () => {
    for (const [palette, selector] of Object.entries(PALETTES)) {
      const t = cssBlock(tokens, selector);
      for (const ground of ["--dp-canvas", "--dp-surface", "--dp-card", "--dp-terminal-head"]) {
        const tint = over(t[ground], t["--dp-selection"]);
        expect(contrast(t["--dp-text"], tint), `${palette} text on the selection over ${ground}`).toBeGreaterThanOrEqual(4.5);
        // At least as visible as the selected row's tint (--dp-accent-soft).
        expect(contrast(tint, t[ground]), `${palette} selection against ${ground}`).toBeGreaterThanOrEqual(contrast(over(t[ground], t["--dp-accent-soft"]), t[ground]));
      }
    }
  });

  it("paints ::selection with it, and leaves xterm, the code editor and Excalidraw their own", () => {
    const rule = /:not\(([^)]*)\)::selection\s*\{([^}]*)\}/.exec(readSource("index.css"));
    expect(rule, "index.css themes ::selection").not.toBeNull();
    // A terminal's body too: its text is in the terminal theme's inks, light on calm's dark green, where the ink would vanish.
    expect(rule![1].split(",").map((s) => s.trim()).sort()).toEqual([".bg-dp-terminal *", ".cm-editor *", ".excalidraw *", ".xterm *"]);
    expect(rule![2]).toMatch(/background:\s*var\(--dp-selection\);/);
    // The palette's own ink, which the tint is made of, whatever colour is chosen for the text.
    expect(rule![2]).toMatch(/color:\s*var\(--dp-accent-ink\);/);
  });
});

describe("selected text in the canvas's own editors reads as shown, after the dark theme's filter", () => {
  const excalidraw = readSource("theme/excalidraw.css");
  /** The block that carries each palette's pair: a dark palette's sits under `.theme--dark`, where Excalidraw's filter runs. */
  const BLOCKS: Record<ThemeChoice, string> = {
    calm: ':root[data-palette="calm"] .excalidraw.excalidraw',
    expressive: ":root .excalidraw.excalidraw.theme--dark",
  };
  const OPAQUE_HEX = /^#[0-9a-f]{6}$/i;

  /** The fill and the ink of the editor's selection, as stored and as the screen shows them (through the filter where there is one). */
  const editorSelection = (palette: ThemeChoice) => {
    const block = cssBlock(excalidraw, BLOCKS[palette]);
    const stored = { fill: block["--editor-selection"], ink: block["--editor-selection-ink"] };
    const { scheme } = SCHEMES[palette];
    return { stored, scheme, fill: displayColorFor(stored.fill, scheme), ink: displayColorFor(stored.ink, scheme) };
  };

  it("stores an opaque pair per palette, pre-inverted exactly where the palette's scheme is dark", () => {
    for (const palette of Object.keys(BLOCKS) as ThemeChoice[]) {
      const { stored, scheme, fill, ink } = editorSelection(palette);
      expect(BLOCKS[palette].includes(".theme--dark"), `${palette}'s block is the filtered one`).toBe(SCHEMES[palette].scheme === "dark");
      expect(stored.fill, `${palette} fill`).toMatch(OPAQUE_HEX);
      expect(stored.ink, `${palette} ink`).toMatch(OPAQUE_HEX);
      // Stored as shown, the dark palettes' ink (near-white) would come out near-black, the bug itself.
      if (scheme === "dark") expect(contrast(stored.ink, ink), `${palette} stored ink against shown`).toBeGreaterThan(10);
      else expect([fill, ink]).toEqual([stored.fill, stored.ink]);
    }
  });

  it("writes the ink on the fill at 4.5:1 as shown, the fill at the 99 % alpha the rule gives it, over the canvas", () => {
    for (const palette of Object.keys(BLOCKS) as ThemeChoice[]) {
      const t = cssBlock(tokens, PALETTES[palette]);
      const { fill, ink } = editorSelection(palette);
      expect(contrast(ink, fill), `${palette} ink on the fill`).toBeGreaterThanOrEqual(4.5);
      // The filter keeps a color's alpha: the 99 % fill lets 1 % of the canvas through.
      expect(contrast(ink, blend(t["--dp-canvas"], fill, 0.99)), `${palette} ink on the fill at 99 %`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("shows a fill that stands out from the canvas as much as a selected row's tint, in the app's own selection look", () => {
    for (const palette of Object.keys(BLOCKS) as ThemeChoice[]) {
      const t = cssBlock(tokens, PALETTES[palette]);
      const { fill, ink } = editorSelection(palette);
      const canvas = t["--dp-canvas"];
      expect(contrast(fill, canvas), `${palette} fill against the canvas`).toBeGreaterThanOrEqual(contrast(over(canvas, t["--dp-accent-soft"]), canvas));
      // The ink the filter reaches is at most #ededed: near the palette's ink, not equal; the fill is all but exact.
      expect(oklabDistance(ink, t["--dp-text"]), `${palette} ink against the ink`).toBeLessThan(0.03);
      expect(oklabDistance(fill, over(canvas, t["--dp-selection"])), `${palette} fill against the app's selection`).toBeLessThan(0.02);
    }
  });

  it("paints the text editors' ::selection with that pair, and a note's with the app's own", () => {
    const bare = excalidraw.replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = [...bare.matchAll(/([^{}]+)\{([^}]*)\}/g)]
      .filter((m) => m[1].includes("::selection"))
      .map((m) => ({ selectors: m[1].split(",").map((s) => s.trim()), body: m[2] }));
    const editors = rules.find((r) => r.selectors.includes(".excalidraw .excalidraw-wysiwyg::selection"));
    expect(editors?.selectors, "the textarea of a text, a label, a note on the canvas, and a frame's name input").toEqual([
      ".excalidraw .excalidraw-wysiwyg::selection",
      '.excalidraw [id*="-frame-name-"] input::selection',
    ]);
    // 99 %, never a fully opaque fill: a browser may draw that one translucent, in another shade; an alpha is left as written.
    expect(editors!.body).toMatch(/background:\s*color-mix\(in srgb, var\(--editor-selection\) 99%, transparent\);/);
    expect(editors!.body).toMatch(/color:\s*var\(--editor-selection-ink\);/);
    // The quick note is DOM in an embeddable, outside the filter: the app's selection, which index.css withholds under `.excalidraw`.
    const note = rules.find((r) => r.selectors.includes(".excalidraw [data-note] *::selection"));
    expect(note, "a note's text takes the app's selection").toBeDefined();
    expect(note!.body).toMatch(/background:\s*var\(--dp-selection\);/);
    expect(note!.body).toMatch(/color:\s*var\(--dp-accent-ink\);/);
    expect(readSource("nodes/note/NoteNode.tsx")).toContain("data-note={nodeId}");
  });
});

describe("text on a selected row (the accent's tint) keeps 4.5:1 (P1-14)", () => {
  const index = readSource("index.css");
  /** The selection's tint over the grounds a selected row sits on: the panels and menus, the cards. */
  const tints = (t: Record<string, string>) => ({ surface: over(t["--dp-surface"], t["--dp-accent-soft"]), card: over(t["--dp-card"], t["--dp-accent-soft"]) });

  it("composites like the audit measured: text-3 on the tint 4.44 in calm; in expressive 5.7 and danger 5.6 since it took Glass's lighter inks (the audit read 4.24 and 4.06)", () => {
    const calm = cssBlock(tokens, PALETTES.calm);
    const expressive = cssBlock(tokens, PALETTES.expressive);
    expect(contrast(calm["--dp-text-3"], tints(calm).surface)).toBeCloseTo(4.44, 1);
    expect(contrast(expressive["--dp-text-3"], tints(expressive).surface)).toBeCloseTo(5.75, 1);
    expect(contrast(expressive["--dp-danger"], tints(expressive).surface)).toBeCloseTo(5.65, 1);
  });

  it("steps a selected row's tertiary text up to a role that reads on the tint, every text-3 inside included", () => {
    const lift = cssBlock(index, "@utility dp-on-soft");
    expect(Object.keys(lift)).toEqual(["--dp-text-3"]);
    // @theme inline writes text-dp-text-3 as var(--dp-text-3), read at the element: the row's own value reaches its children.
    expect(cssBlock(index, "@theme inline")["--color-dp-text-3"]).toBe("var(--dp-text-3)");
    for (const [palette, selector] of Object.entries(PALETTES)) {
      const t = cssBlock(tokens, selector);
      const ink = resolve(t, lift["--dp-text-3"]);
      for (const [ground, tint] of Object.entries(tints(t))) {
        expect(contrast(ink, tint), `${palette} lifted text-3 on the tint over the ${ground}`).toBeGreaterThanOrEqual(4.5);
        for (const role of ["--dp-text", "--dp-text-2"]) expect(contrast(t[role], tint), `${palette} ${role} on the tint over the ${ground}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("writes danger on the tint a step toward the ink, at 4.5:1; ok and wait read there as they are", () => {
    const mix = /^color-mix\(in srgb, var\((--dp-[\w-]+)\) (\d+)%, var\((--dp-[\w-]+)\)\)$/.exec(cssBlock(tokens, ":root")["--dp-danger-on-soft"]);
    expect(mix, "--dp-danger-on-soft is danger mixed toward the ink").not.toBeNull();
    expect([mix![1], mix![3]]).toEqual(["--dp-danger", "--dp-accent-ink"]);
    expect(cssBlock(index, "@theme inline")["--color-dp-danger-on-soft"]).toBe("var(--dp-danger-on-soft)");
    for (const [palette, selector] of Object.entries(PALETTES)) {
      const t = cssBlock(tokens, selector);
      const danger = blend(t[mix![3]], t[mix![1]], Number(mix![2]) / 100);
      for (const [ground, tint] of Object.entries(tints(t))) {
        expect(contrast(danger, tint), `${palette} danger-on-soft on the tint over the ${ground}`).toBeGreaterThanOrEqual(4.5);
      }
      // A selected git row's + count and A/N letter: on the tint over the panel's surface.
      for (const role of ["--dp-ok", "--dp-wait"]) expect(contrast(t[role], tints(t).surface), `${palette} ${role} on the tint`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("turns the lift on in every selected row that holds tertiary text or a danger count", () => {
    const rows: [string, string][] = [
      ["commands/Palette.tsx", "data-[selected=true]:bg-dp-accent-soft data-[selected=true]:dp-on-soft"], // palette and Go to rows
      ["agents/AgentsPanel.tsx", 'variant="choice"'], // the filter: the Toggle's choice look, on the tint when chosen…
      ["components/ui/toggle.tsx", "data-[state=on]:bg-dp-accent-soft data-[state=on]:text-dp-text"],
      ["agents/AgentsPanel.tsx", 'className="gap-1 px-2 data-[state=on]:dp-on-soft"'], // …and its count lifted there
      ["settings/parts.tsx", 'chosen && "bg-dp-accent-soft text-dp-text dp-on-soft hover:bg-dp-accent-soft"'], // a side list's row: the note's excerpt
      ["git/GitWindow.tsx", 'current && "bg-dp-accent-soft text-dp-text hover:bg-dp-accent-soft dp-on-soft"'], // the file row
      ["git/GitWindow.tsx", 'const danger = current ? "text-dp-danger-on-soft" : "text-dp-danger";'],
      ["studio/CodeWorkspace.tsx", 'node.path === active && "bg-dp-accent-soft text-dp-text hover:bg-dp-accent-soft dp-on-soft"'], // the file tree
    ];
    for (const [file, row] of rows) expect(readSource(file), file).toContain(row);
    // The git row writes its − count and D letter in that variable, never in danger itself.
    expect(readSource("git/GitWindow.tsx")).not.toContain('<span className="text-dp-danger">−');
  });
});

describe("an agent's generated output (src/openui) reads in every palette", () => {
  it("writes its text roles and its tones' inks at 4.5:1 on the output's surface and on a card", () => {
    for (const [palette, selector] of Object.entries(PALETTES)) {
      const t = cssBlock(tokens, selector);
      for (const ink of [...TEXT_TOKENS, ...Object.values(TONE_TOKEN)]) {
        for (const ground of GROUND_TOKENS) {
          expect(contrast(t[ink], t[ground]), `${palette} ${ink} on ${ground}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("writes text and the tone's own ink at 4.5:1 on a callout's or a badge's tint, over each of its grounds", () => {
    for (const [palette, selector] of Object.entries(PALETTES)) {
      const t = cssBlock(tokens, selector);
      for (const tone of TONES) {
        for (const ground of GROUND_TOKENS) {
          const tint = blend(t[ground], t[TONE_TOKEN[tone]], TONE_SOFT_ALPHA);
          for (const ink of ["--dp-text", TONE_TOKEN[tone]]) {
            expect(contrast(t[ink], tint), `${palette} ${ink} on ${tone}'s tint over ${ground}`).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }
  });

  it("draws a progress bar at 3:1 at least on its grounds, a graphic's floor (the kit's chart colours are measured in kit/theme.test.ts)", () => {
    for (const [palette, selector] of Object.entries(PALETTES)) {
      const t = cssBlock(tokens, selector);
      for (const ground of GROUND_TOKENS) expect(contrast(t[PROGRESS_TOKEN], t[ground]), `${palette} progress on ${ground}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("draws with exactly those tokens: the progress fill and a toned progress's fill name them", () => {
    expect(sourceFiles()["openui/kit/overrides/Progress.tsx"]).toContain(`bg-${PROGRESS_TOKEN.slice(2)}`);
    // A toned bar is its tone's ink, measured above as text (4.5:1), so past a graphic's 3:1; a status tone draws it as
    // its mark, the same hue in tokens.css, which the glass never lifts toward the text.
    const MARKS: readonly string[] = ["success", "warning", "danger"];
    for (const tone of TONES) expect(TONE_FILL[tone]).toBe(`bg-${TONE_TOKEN[tone].slice(2)}${MARKS.includes(tone) ? "-mark" : ""}`);
  });
});

describe("toasts: every type, the description, the detail and the buttons read in every palette (Alerts)", () => {
  /** The token a class names: `text-dp-ok` → `--dp-ok`, `hover:bg-dp-hover` → `--dp-hover`. */
  const token = (classes: string, prefix: string) => {
    const match = new RegExp(`(?:^|\\s)${prefix}dp-([\\w-]+)(?=\\s|$)`).exec(classes);
    expect(match, `${prefix}dp-… in "${classes}"`).not.toBeNull();
    return `--dp-${match![1]}`;
  };
  /** The detail line of an error toast (lib/errorToast.tsx): its class string. */
  const detail = /className="([^"]*font-mono[^"]*)"/.exec(readSource("lib/errorToast.tsx"))![1];

  it("writes the title, the description and an error's detail at 4.5:1 on the toast's surface", () => {
    for (const [palette, selector] of Object.entries(PALETTES)) {
      const t = cssBlock(tokens, selector);
      for (const [part, classes] of [["title", TOAST_CLASSES.title], ["description", TOAST_CLASSES.description], ["detail", detail]]) {
        expect(contrast(t[token(classes, "text-")], t["--dp-surface"]), `${palette} toast ${part}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("draws each type's icon in a status colour that reads at 4.5:1 on the surface, a tone of its own", () => {
    for (const [palette, selector] of Object.entries(PALETTES)) {
      const t = cssBlock(tokens, selector);
      const tones = Object.entries(TOAST_TONES).map(([type, classes]) => [type, token(classes, "text-")] as const);
      for (const [type, tone] of tones) {
        expect(contrast(t[tone], t["--dp-surface"]), `${palette} ${type} icon`).toBeGreaterThanOrEqual(4.5);
      }
      // The four types that tell something have four tones (the loader is the quiet text).
      expect(new Set(tones.filter(([type]) => type !== "loading").map(([, tone]) => t[tone])).size, palette).toBe(4);
    }
  });

  it("writes the action, the cancel and the close at 4.5:1 on the toast, at rest and under the pointer", () => {
    for (const [palette, selector] of Object.entries(PALETTES)) {
      const t = cssBlock(tokens, selector);
      const surface = t["--dp-surface"];
      for (const part of ["actionButton", "cancelButton", "closeButton"] as const) {
        const classes = TOAST_CLASSES[part];
        expect(contrast(t[token(classes, "text-")], surface), `${palette} ${part}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(t[token(classes, "hover:text-")], over(surface, t[token(classes, "hover:bg-")])), `${palette} ${part}, pointed at`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("edges news as every floating panel, quieter than a failure, 1.5:1 on what it may stand on, and a question in the waiting colour at 3:1", () => {
    const index = readSource("index.css").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(index).toMatch(/\[data-decision-toast\], \[data-resume-toast\]\),\s*[^{]*\.dp-toast-asks\s*\{\s*border-color:\s*var\(--dp-wait\)/);
    for (const [palette, selector] of Object.entries(PALETTES)) {
      const t = cssBlock(tokens, selector);
      expect(contrast(t["--dp-wait"], t["--dp-surface"]), `${palette} question's edge`).toBeGreaterThanOrEqual(3);
      if (SCHEMES[palette as ThemeChoice].scheme !== "dark") continue;
      const edge = over(t["--dp-surface"], t["--dp-float-edge"]);
      expect(contrast(over(t["--dp-surface"], t["--dp-line-strong"]), t["--dp-surface"]), `${palette} a failure's edge`).toBeGreaterThan(contrast(edge, t["--dp-surface"]) + 1);
      for (const ground of ["--dp-surface", "--dp-canvas", "--dp-card", "--dp-terminal-head"]) {
        expect(contrast(edge, t[ground]), `${palette} news edge on ${ground}`).toBeGreaterThanOrEqual(1.5);
      }
    }
  });
});

describe("states the opacity hid: each pair measured in every palette, composited the way the browser does (card 1 of the design audit)", () => {
  const index = readSource("index.css");
  const GROUNDS = ["--dp-canvas", "--dp-surface", "--dp-card", "--dp-terminal-head"];
  const each = (check: (palette: string, t: Record<string, string>) => void) => {
    for (const [palette, selector] of Object.entries(PALETTES)) check(palette, cssBlock(tokens, selector));
  };
  /** The class tokens of the first match's first group (a `className` string), as written in `file`. */
  const classesOf = (file: string, re: RegExp) => {
    const match = re.exec(readSource(file));
    expect(match, `${file}: ${re}`).not.toBeNull();
    return match![1].split(/\s+/);
  };
  /** The alpha, 0 to 1, a class of `classes` with this prefix writes (`bg-dp-danger/15` for `bg-dp-danger/`). */
  const alphaOf = (classes: string[], prefix: string) => {
    const found = classes.find((c) => c.startsWith(prefix));
    expect(found, `${prefix}… in ${classes.join(" ")}`).toBeDefined();
    return Number(found!.slice(prefix.length)) / 100;
  };
  /** --dp-danger-on-soft, danger a step toward the ink, as tokens.css mixes it. */
  const dangerOnSoft = (t: Record<string, string>) => {
    const mix = /^color-mix\(in srgb, var\((--dp-[\w-]+)\) (\d+)%, var\((--dp-[\w-]+)\)\)$/.exec(cssBlock(tokens, ":root")["--dp-danger-on-soft"])!;
    return blend(t[mix[3]], t[mix[1]], Number(mix[2]) / 100);
  };

  it("writes the usage meter's source word in text-3, at 4.5:1 on the title bar's surface and under the pointer, where opacity-70 read 3.4:1 to 4.3:1", () => {
    // Each CLI's name in front of its own chips (Claude's, Codex's): the same word, the same class.
    const hint = classesOf("shell/UsageMeter.tsx", /<span className="([^"]*)">\{AGENTS\.claude\.label\}<\/span>/);
    expect(classesOf("shell/UsageMeter.tsx", /<span className="([^"]*)">\{AGENTS\.codex\.label\}<\/span>/)).toEqual(hint);
    expect(hint).toEqual(["text-dp-text-3"]);
    expect(readSource("shell/TitleBar.tsx")).toContain("dp-glass-strong");
    each((palette, t) => {
      // The title bar is a dp-glass-strong: the surface. The button is a ghost, which fills with --dp-hover under the pointer.
      expect(contrast(t["--dp-text-3"], t["--dp-surface"]), `${palette} hint on the title bar`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t["--dp-text-3"], over(t["--dp-surface"], t["--dp-hover"])), `${palette} hint under the pointer`).toBeGreaterThanOrEqual(4.5);
    });
    // What it read before, the button's text-2 at 70 % over the surface: the audit's 3.67:1 in calm.
    for (const palette of ["calm"] as const) {
      const t = cssBlock(tokens, PALETTES[palette]);
      expect(contrast(blend(t["--dp-surface"], t["--dp-text-2"], 0.7), t["--dp-surface"]), `${palette} the old hint`).toBeLessThan(4.5);
    }
  });

  it("writes the tooltips' second lines (the folder, the live count) at 4.5:1 on the tooltip's inverse ground; text-3 is no ink there", () => {
    // The tooltip is bg-dp-accent text-background: the palette's ink (whatever colour the text takes) under the canvas colour, so the quiet line is the canvas colour at an alpha.
    expect(readSource("components/ui/tooltip.tsx")).toMatch(/bg-dp-accent[^"]*text-background/);
    expect(index).toMatch(/--background: var\(--dp-canvas\);/);
    expect(index).toMatch(/--foreground: var\(--dp-text\);/);
    const alphas: number[] = [];
    for (const file of ["shell/GitChip.tsx", "shell/WorkspaceTabs.tsx", "agents/LaunchFolderBar.tsx"]) {
      const source = readSource(file);
      expect(source, `${file} fades no hint line with opacity`).not.toMatch(/opacity-70/);
      const found = [...source.matchAll(/text-background\/(\d+)/g)].map((m) => Number(m[1]) / 100);
      expect(found.length, `${file} writes its hint's second line`).toBeGreaterThan(0);
      alphas.push(...found);
    }
    each((palette, t) => {
      for (const alpha of alphas) {
        expect(contrast(blend(t["--dp-text"], t["--dp-canvas"], alpha), t["--dp-text"]), `${palette} /${alpha * 100} on the tooltip`).toBeGreaterThanOrEqual(4.5);
      }
      // The card's own suggestion, for the record: text-3 on the tooltip's ground does not read in any palette.
      expect(contrast(t["--dp-text-3"], t["--dp-text"]), `${palette} text-3 on the tooltip`).toBeLessThan(4.5);
    });
  });

  it("rings a stopped agent's dot in text-3 at full strength: 3:1 on every ground, and still a step quieter than idle's text-2", () => {
    const look = (state: string) => classesOf("nodes/terminal/StatusDot.tsx", new RegExp(`\\n  ${state}: "([^"]*)"`));
    const stopped = look("stopped");
    expect(stopped).toContain("border-dp-text-3");
    expect(stopped.filter((c) => c.includes("opacity"))).toEqual([]);
    expect(look("idle")).toContain("border-dp-text-2");
    each((palette, t) => {
      for (const ground of GROUNDS) {
        const ring = contrast(t["--dp-text-3"], t[ground]);
        expect(ring, `${palette} stopped ring on ${ground}`).toBeGreaterThanOrEqual(3);
        expect(ring, `${palette} stopped ring quieter than idle's on ${ground}`).toBeLessThan(contrast(t["--dp-text-2"], t[ground]));
      }
    });
    // The audit's number: the ring at opacity-60 read 2.47:1 in calm.
    const calm = cssBlock(tokens, PALETTES.calm);
    expect(contrast(blend(calm["--dp-surface"], calm["--dp-text-3"], 0.6), calm["--dp-surface"])).toBeCloseTo(2.47, 1);
  });

  it("writes a destructive button's label a step toward the ink, at 4.5:1 on its fill: at rest, under the pointer and on a fill as strong as /20", () => {
    const classes = classesOf("components/ui/button.tsx", /destructive:\s*"([^"]*)"/);
    const rest = alphaOf(classes, "bg-dp-danger/");
    const hover = alphaOf(classes, "hover:bg-dp-danger/");
    expect(hover, "the pointer steps the fill up").toBeGreaterThan(rest);
    // The label is the lifted danger at rest as well as under the pointer: the pointer's step (150 ms on colour) leaves
    // the word where it is, and a frame caught mid-way never shows danger itself on the stronger fill, 4.26:1 in expressive.
    expect(classes).toContain("text-dp-danger-on-soft");
    expect(classes.filter((c) => /(^|:)text-dp-danger$/.test(c)), "no plain danger label").toEqual([]);
    expect(cssBlock(index, "@theme inline")["--color-dp-danger-on-soft"]).toBe("var(--dp-danger-on-soft)");
    each((palette, t) => {
      // Dialogs, panels and the loops bar are surfaces; a board's card is a card; a dialog's footer is a surface under the
      // hover tint (DialogFooter: bg-dp-hover), the ground the audit measured. None is drawn straight on the canvas.
      const grounds = { "--dp-surface": t["--dp-surface"], "--dp-card": t["--dp-card"], "the dialog footer": over(t["--dp-surface"], t["--dp-hover"]) };
      for (const [ground, bg] of Object.entries(grounds)) {
        for (const [state, alpha] of [["at rest", rest], ["under the pointer", hover]] as const) {
          expect(contrast(dangerOnSoft(t), blend(bg, t["--dp-danger"], alpha)), `${palette} ${state} on ${ground}`).toBeGreaterThanOrEqual(4.5);
        }
        // A fill stronger than either state draws (/20) is no state of the button: held on the two grounds a button sits on alone, with room.
        if (ground !== "the dialog footer") expect(contrast(dangerOnSoft(t), blend(bg, t["--dp-danger"], 0.2)), `${palette} on a /20 fill on ${ground}`).toBeGreaterThanOrEqual(4.45);
      }
    });
    // The audit's number: danger itself on the footer's ground at /10 in expressive, the default palette, read 4.26:1 (#e26d6a on #372c2e);
    // 5.67:1 since Expressive took Glass's lighter danger.
    const expressiveTokens = cssBlock(tokens, PALETTES.expressive);
    const footer = over(expressiveTokens["--dp-surface"], expressiveTokens["--dp-hover"]);
    expect(contrast(expressiveTokens["--dp-danger"], blend(footer, expressiveTokens["--dp-danger"], rest))).toBeCloseTo(5.67, 1);
    expect(contrast(dangerOnSoft(expressiveTokens), blend(footer, expressiveTokens["--dp-danger"], rest))).toBeGreaterThanOrEqual(5.5);
    // The audit's number: danger itself on danger/20 in expressive, the default palette, the pair that read 4.26:1; 5.41:1
    // since Expressive took Glass's lighter danger.
    const expressive = cssBlock(tokens, PALETTES.expressive);
    expect(contrast(expressive["--dp-danger"], blend(expressive["--dp-surface"], expressive["--dp-danger"], 0.2))).toBeCloseTo(5.41, 1);
    expect(contrast(dangerOnSoft(expressive), blend(expressive["--dp-surface"], expressive["--dp-danger"], 0.2))).toBeGreaterThanOrEqual(5.5);
  });

  it("gives a menu's destructive row the same pair on its focus fill, in every palette (the dark: step is gone)", () => {
    const row = classesOf("components/ui/dropdown-menu.tsx", /"(group\/dropdown-menu-item[^"]*)"/);
    const fill = alphaOf(row, "data-[variant=destructive]:focus:bg-dp-danger/");
    expect(row).toContain("data-[variant=destructive]:focus:text-dp-danger-on-soft");
    expect(row.filter((c) => c.startsWith("dark:") && c.includes("destructive"))).toEqual([]);
    each((palette, t) => {
      // A menu is the surface (index.css, the data-slot rule).
      expect(contrast(dangerOnSoft(t), blend(t["--dp-surface"], t["--dp-danger"], fill)), `${palette} focused row`).toBeGreaterThanOrEqual(4.5);
    });
  });

  it("brings the composer's focus to the bar, in the shared accent ring that clears 3:1 on the canvas", () => {
    const bar = classesOf("shell/CommandBar.tsx", /data-command-bar className="([^"]*)"/);
    expect(bar).toEqual(expect.arrayContaining(["has-[textarea:focus-visible]:ring-2", "has-[textarea:focus-visible]:ring-dp-accent/70"]));
    // The field has none of its own: it is outline-none, so the bar draws it.
    expect(readSource("agents/CommandInput.tsx")).toMatch(/caret-dp-accent outline-none/);
    each((palette, t) => {
      for (const ground of ["--dp-canvas", "--dp-surface"]) {
        expect(contrast(blend(t[ground], t["--dp-accent"], 0.7), t[ground]), `${palette} bar ring on ${ground}`).toBeGreaterThanOrEqual(3);
      }
    });
  });

  it("steps the accent button's hover clearly (accent/85, no brightness filter), with its label still at 4.5:1 on the hover fill", () => {
    const base = classesOf("components/ui/button.tsx", /default:\s*"([^"]*)"/);
    const hover = alphaOf(base, "hover:bg-dp-accent/");
    const accent = /export function AccentButton[\s\S]*?\n}(?:\r?\n|$)/.exec(readSource("shell/buttons.tsx"))![0];
    // The Button's own hover is the accent's: AccentButton restates none (a twMerge override would win over it).
    expect(accent).not.toMatch(/hover:|brightness|filter/);
    each((palette, t) => {
      for (const ground of ["--dp-canvas", "--dp-surface", "--dp-card"]) {
        const lit = blend(t[ground], t["--dp-accent"], hover);
        expect(contrast(t["--dp-on-accent"], lit), `${palette} label on the hover fill over ${ground}`).toBeGreaterThanOrEqual(4.5);
        // It moved 1.09:1 to 1.10:1 with brightness-110: now a step an eye sees.
        expect(contrast(lit, t["--dp-accent"]), `${palette} hover against rest over ${ground}`).toBeGreaterThanOrEqual(1.25);
      }
    });
  });

  it("greys a row that draws its reason by its ink, never by opacity: text-3 reads 4.5:1 on the menu, the terminal head and under the pointer", () => {
    const palette = readSource("commands/Palette.tsx");
    expect(palette, "the palette's rows").not.toMatch(/data-\[disabled=true\]:opacity-50/);
    expect(palette).toContain('line.disabled !== null ? "truncate text-dp-text-3" : "truncate text-dp-text"');
    expect(palette).toContain('<span className="ml-auto shrink-0 text-xs text-dp-text-3">{line.disabled}</span>');
    const plan = readSource("nodes/kanban/PlanMenu.tsx");
    expect(plan).toContain('<DropdownMenuItem disabled className="text-dp-text-3 data-disabled:opacity-100">');
    expect(plan).toContain('<span className="ml-auto text-xs text-dp-text-3">{t.noCards}</span>');
    expect(readSource("mission/RouterToggle.tsx"), "the inert router switch").not.toMatch(/opacity-50/);
    const agents = readSource("agents/AgentMenu.tsx");
    expect(agents).toContain("disabled:opacity-100");
    // An agent's row has two lines to grey (its name and its maker), and the Fleet and Manager rows, each greyed with what it needs, two.
    expect(agents.match(/group-disabled\/button:text-dp-text-3/g)).toHaveLength(6);
    each((name, t) => {
      for (const ground of ["--dp-surface", "--dp-terminal-head"]) {
        expect(contrast(t["--dp-text-3"], t[ground]), `${name} reason on ${ground}`).toBeGreaterThanOrEqual(4.5);
        // A menu and the palette fill a row under the pointer (--dp-hover).
        expect(contrast(t["--dp-text-3"], over(t[ground], t["--dp-hover"])), `${name} reason under the pointer on ${ground}`).toBeGreaterThanOrEqual(4.5);
      }
      // The audit's number: the reason at opacity-50 read about 2.4:1; under 3:1 in every palette.
      expect(contrast(blend(t["--dp-surface"], t["--dp-text-3"], 0.5), t["--dp-surface"]), `${name} the old reason`).toBeLessThan(3);
    });
  });
});

describe("node chrome keeps a rendered floor when the canvas is zoomed out (audit 3 F-40, D-1e)", () => {
  const index = readSource("index.css");
  const shared = cssBlock(tokens, ":root");
  const px = (value: string) => Number(/^([\d.]+)px$/.exec(value)![1]);
  const floor = px(shared["--dp-chrome-floor"]);
  const cap = px(shared["--dp-chrome-cap"]);
  /** The font size the utility computes: clamp(12px, floor / zoom, cap). */
  const sizeAt = (zoom: number) => Math.min(cap, Math.max(12, floor / zoom));

  it("writes the size as clamp(12px, floor / zoom, cap), a line height of 1.25 and a dot that grows with it", () => {
    const rule = /@utility dp-chrome-text \{([\s\S]*?)\n\}/.exec(index)![1].replace(/\s+/g, " ");
    expect(rule).toContain("font-size: clamp(12px, calc(var(--dp-chrome-floor) / var(--dp-zoom, 1)), var(--dp-chrome-cap));");
    expect(rule).toContain("line-height: 1.25;");
    expect(rule).toContain("& [data-status] { width: 0.6667em; height: 0.6667em; }");
  });

  it("renders at the floor or over it at every step from 100 % down to floor / cap, and is 12 px at rest", () => {
    expect(floor).toBe(10.5);
    expect(cap).toBe(21);
    expect(sizeAt(1)).toBe(12);
    for (let step = 20; step >= 10; step--) {
      const zoom = step / 20;
      expect(sizeAt(zoom) * zoom, `rendered at ${zoom}`).toBeGreaterThanOrEqual(floor - 1e-9);
    }
    // Where the cap binds (below floor / cap = 0.5) the chrome shrinks with the canvas again: the rows could not hold more.
    expect(floor / cap).toBe(0.5);
    expect(sizeAt(0.4)).toBe(cap);
    expect(sizeAt(0.4) * 0.4).toBeLessThan(floor);
  });

  it("fits the rows the node keeps: the cap's line (1.25 high) in the foot's 32 px and the header's 36 px", () => {
    expect(cap * 1.25).toBeLessThanOrEqual(32);
    expect(readSource("nodes/foot/StatusLine.tsx")).toContain("flex h-8 min-w-0 items-center gap-2 px-3 dp-chrome-text");
    const header = readSource("nodes/terminal/NodeHeader.tsx");
    expect(header).toContain("NODE_HEADER_HEIGHT = 36");
    expect(header).toContain("flex h-9 shrink-0 items-center gap-2 border-b border-dp-line bg-dp-terminal-head px-3 dp-chrome-text");
    expect(readSource("nodes/terminal/StatusPill.tsx")).toContain("dp-chrome-text text-dp-text-2");
  });

  // Verify pass: the state word and the foot held the floor but the name (13 px written), the Router and Link chips and the
  // Resume overlay (12 px written) did not: 6.5 and 6 px at 50 %. Each takes the floor from the same variables.
  it("holds the same floor for the header's name, its chips and the Resume overlay: their sizes are written from the same variables", () => {
    const name = /@utility dp-chrome-name \{([\s\S]*?)\n\}/.exec(index)![1].replace(/\s+/g, " ");
    expect(name).toContain("font-size: clamp(var(--text-ui), calc(var(--dp-chrome-floor) / var(--dp-zoom, 1)), var(--dp-chrome-cap));");
    const sizeOfName = (zoom: number) => Math.min(cap, Math.max(13, floor / zoom));
    expect(sizeOfName(1)).toBe(13);
    for (let step = 20; step >= 10; step--) expect(sizeOfName(step / 20) * (step / 20), `name at ${step / 20}`).toBeGreaterThanOrEqual(floor - 1e-9);
    // The names of the node headers.
    for (const file of ["nodes/terminal/NameField.tsx", "nodes/terminal/MinimizedCard.tsx", "nodes/output/OutputNode.tsx", "nodes/subagent/SubagentNode.tsx"])
      expect(readSource(file), file).toContain("dp-chrome-name");
    // What is written under it and beside it: the task line, the preset and model chips, the coordinator mark.
    expect(readSource("nodes/terminal/NodeHeader.tsx")).toContain("dp-chrome-text text-dp-text-2");
    for (const file of ["nodes/terminal/PresetChip.tsx", "nodes/terminal/TerminalHeader.tsx"]) expect(readSource(file), file).toContain("dp-chrome-text");
    // The foot's chips take the line's own size, and the overlay lifts like the line.
    expect(readSource("nodes/terminal/AgentFoot.tsx")).toContain("text-[length:inherit]");
    expect(readSource("mission/RouterToggle.tsx")).toContain('FOOT_SWITCH = "text-[length:inherit]');
    expect(readSource("nodes/terminal/ResumeCard.tsx")).toContain("dp-chrome-text");
  });

  it("feeds the zoom to every node in steps of 0.05, held to 0.5-1, from its wrapper", async () => {
    const { chromeZoom, CHROME_ZOOM_MIN } = await import("@/nodes/chromeZoom");
    expect(CHROME_ZOOM_MIN).toBe(floor / cap);
    expect([2, 1, 0.97, 0.72, 0.5, 0.3].map(chromeZoom)).toEqual([1, 1, 0.95, 0.7, 0.5, 0.5]);
    expect(readSource("nodes/NodeHost.tsx")).toContain('style={{ "--dp-zoom": zoom }');
    expect(readSource("nodes/NodeHost.tsx")).toContain("useCanvas((s) => chromeZoom(s.view.zoom))");
  });
});

describe("the glass chrome's panes read over any background, in each palette (tokens.css, index.css, src/app/ground.ts)", () => {
  const index = readSource("index.css");
  const shared = cssBlock(tokens, ":root");
  /** A palette's tokens as the page reads them: the shared block, then the palette's own over it. */
  const tokensOf = (palette: ThemeChoice) => ({ ...shared, ...cssBlock(tokens, PALETTES[palette]) }) as Record<string, string>;
  const IDS = Object.keys(PALETTES) as ThemeChoice[];
  /** The two backgrounds the glass is worked out for: plain (the canvas and its dots, the default) and a picture. */
  const BACKGROUNDS = { plain: true, picture: false } as const;
  /**
   * What can lie behind a pane. Plain: the canvas alone. A picture: the brightest and the darkest one under the least
   * scrim the palette's Dim allows (white is the worst under Expressive's ink, black under Calm's), and the canvas alone
   * (an image not read yet). A pane's blur never makes a picture brighter than white or darker than black.
   */
  const grounds = (palette: ThemeChoice, plain: boolean): Record<string, string> => {
    const { canvas, dimMin } = GLASS_SCHEMES[palette];
    return plain ? { canvas } : { "white picture": blend("#FFFFFF", canvas, dimMin), "black picture": blend("#000000", canvas, dimMin), canvas };
  };
  /**
   * The glass at an Opacity, as src/app/ground.ts writes it on the root: the palette's tokens with the Opacity's own on
   * top (the pane, its inner tints, the lifted inks). At the tokens' own Opacity on a plain background the two are the same.
   */
  const at = (palette: ThemeChoice, opacity: number, plain: boolean) => ({ ...tokensOf(palette), ...paletteLook(palette, DEFAULT_GLASS_FROST, opacity, plain).vars }) as Record<string, string>;
  /**
   * Each ground text is written on, inside a pane over `ground`: the pane, a surface and a card on it, a card on a
   * surface, a hovered row (on the pane and on a surface), a field, a selected row and a selected tab. The tints are the
   * ones the pane's descendants read (--dp-glass-*, index.css).
   */
  const inside = (ground: string, v: Record<string, string>) => {
    const pane = over(ground, v["--dp-glass-pane"]);
    const surface = over(pane, v["--dp-glass-inner"]);
    return {
      pane,
      surface,
      card: over(pane, v["--dp-glass-inner-2"]),
      "card on a surface": over(surface, v["--dp-glass-inner-2"]),
      "hovered row": over(pane, v["--dp-glass-hover"]),
      "hovered row on a surface": over(surface, v["--dp-glass-hover"]),
      field: over(pane, v["--dp-glass-field"]),
      "field on a surface": over(surface, v["--dp-glass-field"]),
      "selected row": over(pane, v["--dp-glass-soft"]),
      "selected tab": over(pane, v["--dp-glass-tab-on"]),
    };
  };
  /** Where a selection's tint stands, text-3 is lifted to text-2 and danger is written as danger-on-soft (index.css, dp-on-soft). */
  const SELECTED = ["selected row", "selected tab"];
  /** Where the hover's fill stands, text-3 is lifted to text-2 the same way (index.css, bg-dp-hover). */
  const HOVERED = ["hovered row", "hovered row on a surface"];
  /** The inks written on a ground inside a pane, each held at 4.5:1 there. The ink and the accent's ink are the palette's one ink. */
  const inksOn = (where: string) =>
    SELECTED.includes(where)
      ? ["--dp-text", "--dp-text-2", "--dp-ok", "--dp-wait"]
      : ["--dp-text", "--dp-text-2", ...(HOVERED.includes(where) ? [] : ["--dp-text-3"]), "--dp-accent-ink", "--dp-wait", "--dp-ok", "--dp-danger"];
  const dangerOnSoft = (v: Record<string, string>) => {
    const mix = /^color-mix\(in srgb, var\((--dp-[\w-]+)\) (\d+)%, var\((--dp-[\w-]+)\)\)$/.exec(shared["--dp-danger-on-soft"])!;
    return blend(v[mix[3]], v[mix[1]], Number(mix[2]) / 100);
  };

  it("keeps the Dim floors where the first paint and the tokens' default start, and the panes' ranges with them", async () => {
    const { GROUND_DIM_MIN, GROUND_DIM_MAX, DEFAULT_DIM, GROUND_BLUR_MAX, GROUND_FROST_MAX, GROUND_OPACITY_MIN, GROUND_OPACITY_MAX } = await import("@/app/ground");
    expect(Number(shared["--dp-ground-dim"])).toBe(DEFAULT_DIM);
    // The least of the palettes' floors is the setting's own; each palette holds its picture to its own (ground.ts).
    expect(GROUND_DIM_MIN).toBe(Math.min(...IDS.map((palette) => GLASS_SCHEMES[palette].dimMin)));
    expect(DEFAULT_DIM).toBeGreaterThanOrEqual(GROUND_DIM_MIN);
    const firstPaint = readSource("../public/first-paint.js");
    expect(firstPaint).toContain(`ground.dim <= ${GROUND_DIM_MAX}`);
    expect(firstPaint).toContain(`ground.blur <= ${GROUND_BLUR_MAX}`);
    // Frost and Opacity: the same ranges, and the same defaults in the tokens.
    expect(firstPaint).toContain(`frost <= ${GROUND_FROST_MAX}`);
    expect(firstPaint).toContain(`opacity >= ${GROUND_OPACITY_MIN} && opacity <= ${GROUND_OPACITY_MAX}`);
    expect(Number(shared["--dp-glass-opacity"])).toBe(DEFAULT_GLASS_OPACITY);
    expect(shared["--dp-glass-frost"]).toBe(`${DEFAULT_GLASS_FROST}px`);
  });

  for (const palette of ["calm", "expressive"] as const) {
    for (const [background, plain] of Object.entries(BACKGROUNDS)) {
      it(`${palette}, ${background}: writes every text role, the accent's ink and the status colors at 4.5:1 inside a pane, at every Opacity the slider offers`, () => {
        for (const opacity of OPACITY_STEPS) {
          const v = at(palette, opacity, plain);
          for (const [ground, hex] of Object.entries(grounds(palette, plain))) {
            for (const [where, bg] of Object.entries(inside(hex, v))) {
              for (const ink of inksOn(where)) expect(contrast(v[ink], bg), `${ink} on the ${where} over the ${ground} at ${opacity}`).toBeGreaterThanOrEqual(4.5);
              if (SELECTED.includes(where)) expect(contrast(dangerOnSoft(v), bg), `danger-on-soft on the ${where} over the ${ground} at ${opacity}`).toBeGreaterThanOrEqual(4.5);
            }
          }
        }
      });

      it(`${palette}, ${background}: draws a control's boundary and the status marks at 3:1 inside a pane, at every Opacity`, () => {
        for (const opacity of OPACITY_STEPS) {
          const v = at(palette, opacity, plain);
          for (const [ground, hex] of Object.entries(grounds(palette, plain))) {
            // Every ground a control or a mark can sit on, a selected row and a hovered one included.
            for (const [where, bg] of Object.entries(inside(hex, v))) {
              expect(contrast(over(bg, v["--dp-line-strong"]), bg), `line-strong on the ${where} over the ${ground} at ${opacity}`).toBeGreaterThanOrEqual(3);
              // The marks are the palette's own, never lifted: the tints keep them at a graphic's floor.
              for (const mark of MARK_TOKENS) expect(contrast(v[mark], bg), `${mark} on the ${where} over the ${ground} at ${opacity}`).toBeGreaterThanOrEqual(3);
            }
          }
        }
      });

      it(`${palette}, ${background}: holds the minimum (55 %) and the default (60 %), with nothing short and no ground the lift could not reach`, () => {
        for (const opacity of [GLASS_OPACITY_MIN, DEFAULT_GLASS_OPACITY]) {
          expect(paletteLook(palette, DEFAULT_GLASS_FROST, opacity, plain).short, `at ${opacity}`).toEqual([]);
        }
      });
    }

    it(`${palette}: lifts nothing on a plain background, at any Opacity: the inks, the boundary and the tints are the palette's own`, () => {
      const t = tokensOf(palette);
      for (const opacity of OPACITY_STEPS) {
        const { vars } = paletteLook(palette, DEFAULT_GLASS_FROST, opacity, true);
        for (const name of [...LIFTED_ROLES, "--dp-line-strong", "--dp-glass-inner", "--dp-glass-inner-2", "--dp-glass-hover", "--dp-glass-soft", "--dp-glass-tab-on", "--dp-glass-field"] as const) {
          expect(vars[name], `${name} at ${opacity}`).toBe(t[name]);
        }
      }
    });

    it(`${palette}: gives what must hide what scrolls under it the pane's own reading over the canvas, opaque, at every Opacity`, () => {
      const t = tokensOf(palette);
      const canvas = t["--dp-canvas"];
      expect(t["--dp-glass-solid"]).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(oklabDistance(t["--dp-glass-solid"], over(canvas, t["--dp-glass-pane"]))).toBeLessThan(0.02);
      for (const ink of ["--dp-text", "--dp-text-2", "--dp-text-3"]) expect(contrast(t[ink], t["--dp-glass-solid"]), ink).toBeGreaterThanOrEqual(4.5);
      for (const plain of [true, false]) {
        for (const opacity of OPACITY_STEPS) {
          const v = at(palette, opacity, plain);
          expect(v["--dp-glass-solid"], `at ${opacity}`).toMatch(/^#[0-9A-Fa-f]{6}$/);
          expect(oklabDistance(v["--dp-glass-solid"], over(canvas, v["--dp-glass-pane"])), `at ${opacity}`).toBeLessThan(0.02);
          for (const ink of ["--dp-text", "--dp-text-2", "--dp-text-3"]) expect(contrast(v[ink], v["--dp-glass-solid"]), `${ink} at ${opacity}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
  }

  // What floats over the canvas lies over whatever is drawn there, a terminal's dark body among it: in Calm, over the
  // person's picture, the zoom's figure read 3.7:1 there (2026-12-30). It has a pane and three inks of its own.
  for (const palette of ["calm", "expressive"] as const) {
    it(`${palette}: reads what floats over the canvas over a terminal's dark body as over the picture, at every Opacity (--dp-glass-over-canvas)`, () => {
      const t = tokensOf(palette);
      for (const opacity of OPACITY_STEPS) {
        for (const plain of [true, false]) {
          const v = at(palette, opacity, plain);
          /** A chrome token as the browser reads it there. */
          const read = (name: string): string => {
            const value = t[name];
            const floored = /^color-mix\(in srgb, (#\w{6}) calc\(max\(var\(--dp-glass-opacity, [\d.]+\), ([\d.]+)\) \* 100%\), transparent\)$/.exec(value);
            if (floored) return `rgba(${[1, 3, 5].map((i) => parseInt(floored[1].slice(i, i + 2), 16)).join(",")},${Math.max(opacity, Number(floored[2]))})`;
            const mixed = /^color-mix\(in srgb, var\((--dp-[\w-]+)\) (\d+)%, var\((--dp-[\w-]+)\)\)$/.exec(value);
            return mixed ? blend(v[mixed[3]], v[mixed[1]], Number(mixed[2]) / 100) : resolve(v, value);
          };
          const chrome: Record<string, string> = {
            ...v,
            "--dp-glass-pane": read("--dp-glass-over-canvas"),
            "--dp-text-3": read("--dp-over-canvas-text-3"),
            "--dp-wait": read("--dp-over-canvas-wait"),
            "--dp-ok": read("--dp-over-canvas-ok"),
            "--dp-danger": read("--dp-over-canvas-danger"),
          };
          for (const [ground, hex] of Object.entries({ ...grounds(palette, plain), "terminal's body": t["--dp-terminal"] })) {
            for (const [where, bg] of Object.entries(inside(hex, chrome))) {
              for (const ink of inksOn(where)) expect(contrast(chrome[ink], bg), `${ink} on the ${where} over the ${ground} at ${opacity}`).toBeGreaterThanOrEqual(4.5);
              for (const mark of MARK_TOKENS) expect(contrast(v[mark], bg), `${mark} on the ${where} over the ${ground} at ${opacity}`).toBeGreaterThanOrEqual(3);
              expect(contrast(over(bg, v["--dp-line-strong"]), bg), `line-strong on the ${where} over the ${ground} at ${opacity}`).toBeGreaterThanOrEqual(3);
            }
          }
          // Expressive's dark pane hides a terminal as it is: nothing of its own there.
          if (palette === "expressive") expect(chrome).toEqual(v);
        }
      }
    });
  }

  it("gives that pane to what stands over the canvas, and never to a docked bar or rail", () => {
    const rule = /:root\[data-palette\] :where\(([^)]*)\):not\(\[data-docked\] \*\) \{([^}]*)\}/.exec(index.replace(/\r\n/g, "\n"));
    const CHROME = {
      "data-title-bar": "shell/TitleBar.tsx",
      "data-activity-rail": "shell/ActivityRail.tsx",
      "data-tool-rail": "shell/ToolRail.tsx",
      "data-zoom-control": "shell/ZoomControl.tsx",
      "data-git-chip": "shell/GitChip.tsx",
      "data-command-bar": "shell/CommandBar.tsx",
      "data-mode-exit": "shell/ModeExit.tsx",
      "data-selection-panel": "canvas/SelectionPanel.tsx",
      // The toasts too, the ones that ask among them: a second line read 3.73:1 over a dark terminal in Calm (2026-12-30).
      "data-decision-toast": "shell/DecisionToast.tsx",
      "data-resume-toast": "agents/ResumeAllToast.tsx",
    };
    // Sonner writes its own toast's mark.
    expect(rule?.[1].split(", ").filter((mark) => mark !== "[data-sonner-toast]")).toEqual(Object.keys(CHROME).map((mark) => `[${mark}]`));
    expect(rule?.[1]).toContain("[data-sonner-toast]");
    for (const [mark, file] of Object.entries(CHROME)) expect(readSource(file), file).toMatch(new RegExp(`(?<![\\w\\[.-])${mark}(?![\\w-])`));
    expect(rule![2].replace(/\s+/g, " ").trim()).toBe(
      [
        "--dp-surface: var(--dp-glass-over-canvas);",
        // The hover's fill is laid on that pane too, or a chip turned grey again under the pointer.
        "--dp-hover: color-mix(in srgb, var(--dp-glass-hover-tone) calc(var(--dp-glass-hover-alpha) * 100%), var(--dp-glass-over-canvas));",
        "--dp-text-3: var(--dp-over-canvas-text-3);",
        "--dp-wait: var(--dp-over-canvas-wait);",
        "--dp-ok: var(--dp-over-canvas-ok);",
        "--dp-danger: var(--dp-over-canvas-danger);",
      ].join(" "),
    );
  });

  it("reads every text role at 4.5:1 and the marks at 3:1 at every Opacity and every Dim, the inks solved at the Dim set", async () => {
    const { GROUND_DIM_MIN, GROUND_DIM_MAX } = await import("@/app/ground");
    const dims = Array.from({ length: Math.round((GROUND_DIM_MAX - GROUND_DIM_MIN) / 0.05) + 1 }, (_, i) => Math.round((GROUND_DIM_MIN + i * 0.05) * 100) / 100);
    for (const palette of IDS) {
      const { canvas, dimMin } = GLASS_SCHEMES[palette];
      for (const dim of dims) {
        for (const opacity of OPACITY_STEPS) {
          const look = paletteLook(palette, DEFAULT_GLASS_FROST, opacity, false, dim);
          const at = `${palette} at Dim ${dim}, Opacity ${opacity}`;
          expect(look.short, at).toEqual([]);
          const v = { ...tokensOf(palette), ...look.vars } as Record<string, string>;
          for (const picture of ["#FFFFFF", "#000000"]) {
            for (const [where, bg] of Object.entries(inside(blend(picture, canvas, Math.max(dim, dimMin)), v))) {
              for (const ink of inksOn(where)) expect(contrast(v[ink], bg), `${ink} on the ${where} over ${picture}, ${at}`).toBeGreaterThanOrEqual(4.5);
              if (SELECTED.includes(where)) expect(contrast(dangerOnSoft(v), bg), `danger-on-soft on the ${where}, ${at}`).toBeGreaterThanOrEqual(4.5);
              for (const mark of MARK_TOKENS) expect(contrast(v[mark], bg), `${mark} on the ${where}, ${at}`).toBeGreaterThanOrEqual(3);
            }
          }
        }
      }
    }
  }, 60_000);

  it("draws a field's edge at 3:1 over any picture, at every Opacity and Dim; over the picture's own light once it is read, near 3:1 as drawn", () => {
    /** A field's edge over its fill against the ground it stands on, inside a pane over `behind`. */
    const edges = (behind: string, v: Record<string, string>) => {
      const all = inside(behind, v);
      return (["pane", "surface", "card", "card on a surface"] as const).map((where) => contrast(over(over(all[where], v["--dp-glass-field"]), v["--dp-field-edge"]), all[where]));
    };
    // A dark picture with a light place, as the person's own: the lightest and the darkest of it, blurred.
    const ends = { light: "#C1B1A0", dark: "#190A0C" };
    for (const palette of IDS) {
      const { canvas, dimMin, picture } = GLASS_SCHEMES[palette];
      for (const dim of [dimMin, 0.62, 0.85]) {
        for (const opacity of OPACITY_STEPS) {
          const at = `${palette} at Dim ${dim}, Opacity ${opacity}`;
          const unread = { ...tokensOf(palette), ...paletteLook(palette, DEFAULT_GLASS_FROST, opacity, false, dim).vars } as Record<string, string>;
          for (const behind of [blend(picture, canvas, dim), canvas]) for (const ratio of edges(behind, unread)) expect(ratio, at).toBeGreaterThanOrEqual(3);
          const read = { ...tokensOf(palette), ...paletteLook(palette, DEFAULT_GLASS_FROST, opacity, false, dim, ends).vars } as Record<string, string>;
          for (const behind of [ends.light, ends.dark].map((end) => blend(end, canvas, dim))) {
            for (const ratio of edges(behind, read)) {
              expect(ratio, `${at}, read`).toBeGreaterThanOrEqual(3);
              // Never far over it: on a clear pane the picture's light and dark places are far apart.
              expect(ratio, `${at}, read`).toBeLessThanOrEqual(4);
            }
          }
        }
      }
    }
    // Knowing the picture never makes the edge stronger.
    const alpha = (v: Record<string, string>) => Number(/,([\d.]+)\)$/.exec(v["--dp-field-edge"])![1]);
    expect(alpha(paletteLook("expressive", 20, 0.6, false, 0.45, ends).vars)).toBeLessThan(alpha(paletteLook("expressive", 20, 0.6, false, 0.45).vars));
    // The words are never fitted to it: they hold over any picture.
    expect(paletteLook("expressive", 20, 0.6, false, 0.45, ends).vars["--dp-text-3"]).toBe(paletteLook("expressive", 20, 0.6, false, 0.45).vars["--dp-text-3"]);
  });

  it("tells a floating panel from a card of its own colour under it, over any picture and the plain canvas, by its edge or its fill", () => {
    const seen: number[] = [];
    for (const palette of IDS) {
      const { canvas, dimMin } = GLASS_SCHEMES[palette];
      for (const plain of [true, false]) {
        for (const opacity of OPACITY_STEPS) {
          const v = at(palette, opacity, plain);
          for (const behind of plain ? [canvas] : ["#FFFFFF", "#C1B1A0", "#190A0C", "#000000"].map((end) => blend(end, canvas, dimMin))) {
            const node = over(behind, v["--dp-glass-pane"]);
            // What opens over the page: the pane again in Expressive, its opaque reading in Calm (--dp-glass-over). The Edit panel is the pane in both, nearer the opaque one in Calm over the canvas.
            for (const fill of [over(node, v["--dp-glass-pane"]), v["--dp-glass-solid"]]) {
              const edge = over(fill, v["--dp-float-edge"]);
              expect(contrast(edge, fill), `${palette} edge on its fill at ${opacity}`).toBeGreaterThanOrEqual(1.6);
              seen.push(Math.max(contrast(edge, node), contrast(fill, node)));
            }
          }
        }
      }
    }
    // The least is Calm over a near-black picture at the least Dim, where the edge and the fill each read 1.3:1, and the shadow is over it.
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(1.3);
  });

  it("keeps the second and third inks apart: a darker picture never brings them closer, and at a Dim of 62 % they are two", () => {
    const apart = (palette: ThemeChoice, dim: number) => {
      const { vars } = paletteLook(palette, DEFAULT_GLASS_FROST, DEFAULT_GLASS_OPACITY, false, dim);
      return contrast(vars["--dp-text-2"], vars["--dp-text-3"]);
    };
    for (const palette of IDS) {
      const steps = [0.45, 0.55, 0.62, 0.7, 0.85].map((dim) => apart(palette, dim));
      expect(steps, palette).toEqual([...steps].sort((a, b) => a - b));
    }
    expect(apart("expressive", 0.62)).toBeGreaterThanOrEqual(1.25);
    // At the least Dim, the default, too: what they were before the hover was made to be seen (1.18:1; 1.09:1 when text-3 was measured on it).
    expect(apart("expressive", 0.45)).toBeGreaterThanOrEqual(1.17);
  });

  it("carries the third ink's step up in the hover's own fill, so no row can take the one and forget the other", () => {
    expect(index).toMatch(/@utility bg-dp-hover \{\s*background-color: var\(--dp-hover\);\s*--dp-text-3: var\(--dp-text-2\);\s*\}/);
    // Nothing writes the fill past the utility but the editor's line and its matches, which step their comments up themselves.
    const wrote = Object.entries(sourceFiles()).filter(([file, text]) => /\.tsx?$/.test(file) && !file.startsWith("theme/") && /["(]var\(--dp-hover\)|bg-\(--dp-hover\)|bg-\[var\(--dp-hover\)/.test(text)).map(([file]) => file);
    expect(wrote).toEqual(["studio/CodeEditor.tsx"]);
    const fills = readSource("studio/CodeEditor.tsx").match(/backgroundColor: "var\(--dp-hover\)"[^}]*/g)!;
    for (const fill of fills) expect(fill).toContain('"--dp-text-3": "var(--dp-text-2)"');
  });

  it("gives Calm a dark hairline for an edge and no line of light, its float shadow under what floats; Expressive its light rims", () => {
    const calm = tokensOf("calm");
    const expressive = tokensOf("expressive");
    expect(calm["--dp-glass-edge"]).toMatch(/^rgba\(23,63,50,0\.\d+\)$/);
    expect([calm["--dp-glass-light"], calm["--dp-glass-group-light"]]).toEqual(["0 0 #0000", "0 0 #0000"]);
    expect([calm["--dp-glass-float"], calm["--dp-glass-shadow"]]).toEqual([calm["--dp-float-shadow"], calm["--dp-float-shadow"]]);
    expect(expressive["--dp-glass-edge"]).toMatch(/^rgba\(255,255,255,0\.\d+\)$/);
    expect(expressive["--dp-glass-light"]).toMatch(/^inset 0 1px 0 rgba\(255,255,255,0\.\d+\)$/);
    expect(expressive["--dp-glass-float"]).toBe(expressive["--dp-glass-light"]);
    // A rail or a bar lifts by the float token; what floats over the rest adds the shadow.
    expect(index).toMatch(/--dp-float-shadow: var\(--dp-glass-float\);/);
    expect(index).toMatch(/--dp-shadow: var\(--dp-glass-light\), var\(--dp-glass-shadow\);/);
  });

  it("holds the words that would stand on the bare picture in the pane's tint: the empty canvas's and a step timeline's", () => {
    expect(index).toMatch(/:root\[data-palette\] \[data-empty-canvas\] > div \{[^}]*background: var\(--dp-glass-pane\);/);
    expect(index).toMatch(/:root\[data-palette\] \[data-step-label\] \{[^}]*background: var\(--dp-glass-pane\);/);
    expect(readSource("canvas/overlay/StepTimelines.tsx")).toMatch(/data-step-label="" className="[^"]*text-dp-text-2/);
    const panes = /:root\[data-palette\]\s*:where\(([^{]*)\)\s*\{\s*--dp-surface: var\(--dp-glass-pane\);/.exec(index);
    expect(panes, "the pane rule").not.toBeNull();
    expect(panes![1]).toContain("[data-empty-canvas] > div");
  });

  it("frosts a group's body lighter than a pane, a third of its tint over the canvas's blur, and makes its label tab a pane", () => {
    // No pane: a third of the panes' tint (a fifth at the default Opacity), over the blur of what moves with the canvas.
    expect(shared["--dp-glass-group"]).toBe("color-mix(in srgb, var(--dp-glass-pane) 33%, transparent)");
    expect(tokensOf("expressive")["--dp-glass-group-light"]).toMatch(/^inset 0 1px 0 rgba\(255,255,255,0\.\d+\)$/);
    for (const palette of IDS) expect(Number(/,(0\.\d+)\)$/.exec(tokensOf(palette)["--dp-glass-pane"])![1]), palette).toBe(0.6);
    // Laid on the groups GroupBackdrops marks, in every palette, and kept to its box. That selector is the one switch:
    // the only rule that frosts, and GroupBackdrops marks the groups never asking which palette is on.
    // The tint and the blur on its pane in sight (FrostPane); the light along its top on the outline, over the pane.
    expect(index).toMatch(/:root\[data-palette\] \[data-backdrop\]\[data-frost\] \{\s*background-color: transparent;\s*contain: strict;\s*\}/);
    expect(index).toMatch(
      /:root\[data-palette\] \[data-backdrop\]\[data-frost\] > \[data-frost-pane\] \{\s*background-color: var\(--dp-glass-group\);\s*-webkit-backdrop-filter: var\(--dp-glass-blur-canvas\);\s*backdrop-filter: var\(--dp-glass-blur-canvas\);\s*\}/,
    );
    expect(index).toMatch(/:root\[data-palette\] \[data-backdrop\]\[data-frost\]::after \{[^}]*box-shadow: var\(--dp-glass-group-light\);\s*\}/);
    expect(index.match(/\[data-frost\]/g)).toHaveLength(3);
    const backdrops = readSource("canvas/overlay/GroupBackdrops.tsx");
    expect(backdrops).toContain('data-frost={isGroup(frame) && !frame.nest ? "" : undefined}');
    expect(backdrops).not.toMatch(/usePalette|currentPalette|themeStore|"glass"/);
    // The label tab: one of the panes, the tint written on by bg-dp-surface, blurred as the nodes it moves with are.
    const panes = /:root\[data-palette\]\s*:where\(([^{]*)\)\s*\{\s*--dp-surface: var\(--dp-glass-pane\);/.exec(index);
    expect(panes![1]).toContain("[data-group-label]");
    expect(index).toMatch(/:where\([^{]*\[data-group-label\]\)\s*\{\s*box-shadow: var\(--dp-glass-light\)/);
    expect(readSource("canvas/overlay/GroupLabels.tsx")).toMatch(/data-group-label=""[\s\S]{0,200}className="[^"]*bg-dp-surface/);
    // Its words are the pane's own inks, measured on a pane over each background above.
    expect(readSource("canvas/overlay/GroupLabels.tsx")).toMatch(/text-dp-text-2/);
  });

  it("lays the glass through the tokens, so a pane's hover, pressed state and focus ring still win", () => {
    const bare = index.replace(/\/\*[\s\S]*?\*\//g, "");
    // No glass rule sets a pane's background or its shadow outright, but the words' backing, the terminal's frame and
    // body, a group's frost (no pane, no state of its own), a grown card's solid ground, the frame round the Chat view's still background (clear on it),
    // and the nodes' light, which keeps a focus ring's own shadows.
    for (const [, selectors, body] of bare.matchAll(/(:root\[data-palette\][^{]*)\{([^}]*)\}/g)) {
      if (/data-empty-canvas|data-step-label|data-terminal\]|data-terminal-body|dp-ambient|data-frost|data-chat-ground|data-ask-grown/.test(selectors)) continue;
      expect(body, selectors).not.toMatch(/(^|;)\s*background(-color)?:/);
      if (/box-shadow:/.test(body)) expect(body, selectors).toMatch(/box-shadow: var\(--dp-glass-light\), var\(--tw-ring-offset-shadow, 0 0 #0000\), var\(--tw-ring-shadow, 0 0 #0000\);/);
    }
    // A pane's own hover is its tint lifted by the ink; what it holds hovers with the ink's veil.
    for (const palette of IDS) {
      const t = tokensOf(palette);
      const ink = t["--dp-text"];
      const inkRgb = [1, 3, 5].map((i) => parseInt(ink.slice(i, i + 2), 16)).join(",");
      expect(t["--dp-glass-hover"], palette).toBe(`rgba(${inkRgb},${t["--dp-glass-hover-alpha"]})`);
      expect(t["--dp-glass-hover-tone"], palette).toBe(ink);
    }
    expect(tokensOf("expressive")["--dp-glass-hover"]).toBe(tokensOf("expressive")["--dp-hover"]);
  });
});

describe("a frosted terminal's ink reads over any background, down to the least opacity its palette allows (index.css, nodes/terminal/frost.ts)", () => {
  const index = readSource("index.css").replace(/\/\*[\s\S]*?\*\//g, "");
  /**
   * What can lie behind a terminal's body: the brightest and the darkest picture under the palette's least scrim, and
   * the canvas alone (also the plain background). White is the bound, as for the panes: a blur never makes a picture
   * brighter; (242,240,234) is the lightest of a real photograph's whites, kept for the figures the card quotes.
   */
  const grounds = (palette: ThemeChoice) => {
    const { canvas, dimMin } = GLASS_SCHEMES[palette];
    return {
      "white picture": blend("#FFFFFF", canvas, dimMin),
      "paper-white picture": blend("#F2F0EA", canvas, dimMin),
      "black picture": blend("#000000", canvas, dimMin),
      canvas,
    };
  };

  it("lays the pane itself as a body over the canvas's blur, Calm's its own dark colour, xterm's viewport cleared, the frame clear", () => {
    const body = /:root\[data-terminal-frost\] \[data-terminal-body\] \{([^}]*)\}/.exec(index);
    expect(body, "the frosted body's rule").not.toBeNull();
    expect(body![1]).toContain("background-color: var(--dp-terminal-glass);");
    expect(body![1]).toContain("-webkit-backdrop-filter: var(--dp-glass-blur-canvas);");
    expect(body![1]).toContain("backdrop-filter: var(--dp-glass-blur-canvas);");
    // What that glass is, per palette (tokens.css): the pane in Expressive, the dark terminal colour in Calm.
    expect(cssBlock(tokens, PALETTES.expressive)["--dp-terminal-glass"]).toBe("var(--dp-glass-pane)");
    expect(cssBlock(tokens, PALETTES.expressive)["--dp-terminal-inset"]).toBe("transparent");
    expect(cssBlock(tokens, PALETTES.calm)["--dp-terminal-glass"]).toBe("color-mix(in srgb, var(--dp-terminal) calc(var(--dp-terminal-opacity, 0.85) * 100%), transparent)");
    expect(cssBlock(tokens, PALETTES.calm)["--dp-terminal-inset"]).toBe("var(--dp-terminal-glass)");
    // A terminal node's body carries it behind its content, so a card over the terminal blurs the words under it.
    const behind = /:root\[data-terminal-frost\] \[data-terminal\] > \[data-terminal-body\]::before \{([^}]*)\}/.exec(index);
    expect(behind![1]).toContain("background-color: var(--dp-terminal-glass);");
    expect(behind![1]).toContain("backdrop-filter: var(--dp-glass-blur-canvas);");
    expect(index).toMatch(/:root\[data-terminal-frost\] \[data-terminal\] > \[data-terminal-body\] \{\s*background-color: transparent;\s*-webkit-backdrop-filter: none;\s*backdrop-filter: none;\s*isolation: isolate;/);
    // Inside a pane (a Fleet's session, the Chat view's dock) it is that pane's glass: no second one.
    expect(index).toMatch(/:root\[data-terminal-frost\] :is\(\.dp-glass, \.dp-glass-strong, \[data-fleet\]\) \[data-terminal-body\] \{\s*background-color: var\(--dp-terminal-inset\);/);
    expect(readSource("nodes/fleet/FleetNode.tsx")).toContain('data-terminal-body="" className={cn(TERMINAL_BODY, "min-h-30 bg-dp-terminal")}');
    // Every xterm under the gate draws on what its host paints.
    expect(index).toMatch(/:root\[data-terminal-frost\] \.xterm \.xterm-viewport \{\s*background-color: transparent;\s*\}/);
    expect(index).toMatch(/:root\[data-terminal-frost\] :is\(\[data-terminal\], \[data-subagent\]\) \{\s*background-color: transparent;\s*\}/);
    // Unfrosted, the body is opaque, and a subagent's transcript is a terminal's body too.
    expect(index).toMatch(/:root\[data-palette\] \[data-terminal-body\] \{\s*background-color: var\(--dp-terminal\);\s*\}/);
    expect(index.indexOf(":root[data-terminal-frost] [data-terminal-body] {")).toBeGreaterThan(index.indexOf(":root[data-palette] [data-terminal-body] {"));
    expect(readSource("nodes/subagent/SubagentNode.tsx")).toMatch(/ref=\{scrollRef\}\s*data-terminal-body=""/);
    expect(readSource("nodes/terminal/TerminalNode.tsx")).toContain('data-terminal-body=""');
  });

  /** A terminal's body in a palette: the pane itself, or its own dark colour (glass.ts, terminalBody). */
  const bodyOf = (palette: ThemeChoice) => (GLASS_SCHEMES[palette].terminalBody === "pane" ? hex(GLASS_SCHEMES[palette].pane) : cssBlock(tokens, PALETTES[palette])["--dp-terminal"]);

  for (const palette of ["calm", "expressive"] as const) {
    it(`${palette}: keeps the terminal's own text at 4.5:1 on its body over the brightest picture, at the palette's floor and at the default`, async () => {
      const { TERMINAL_THEMES } = await import("@/nodes/terminal/terminalTheme");
      const t = cssBlock(tokens, PALETTES[palette]);
      const ink = TERMINAL_THEMES[palette].foreground;
      expect(TERMINAL_THEMES[palette].background).toBe(t["--dp-terminal"]);
      const opacities = { "the palette's floor": GLASS_SCHEMES[palette].terminalOpacityMin, "the default": terminalOpacityFor(palette, DEFAULT_GLASS_OPACITY) };
      for (const [ground, hex] of Object.entries(grounds(palette))) {
        for (const [where, opacity] of Object.entries(opacities)) {
          expect(contrast(ink, blend(hex, bodyOf(palette), opacity)), `the ink at ${where} over the ${ground}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
  }

  it("quotes the card's figures: the ink over the white picture's frosted body, at each palette's floor and default", async () => {
    const { TERMINAL_THEMES } = await import("@/nodes/terminal/terminalTheme");
    const figure = (palette: ThemeChoice, opacity: number) => contrast(TERMINAL_THEMES[palette].foreground, blend(grounds(palette)["white picture"], bodyOf(palette), opacity));
    expect(figure("expressive", 0.55)).toBeCloseTo(7.5, 1);
    expect(figure("expressive", 0.6)).toBeCloseTo(8.3, 1);
    // Calm's cream ink on its green body: 3.0:1 at 50 %, which is why its floor is no lower than 70 %; the lifts of the other colours want 85 % (below).
    expect(figure("calm", 0.5)).toBeLessThan(4.5);
    expect(figure("calm", 0.7)).toBeCloseTo(4.9, 1);
    expect(figure("calm", 0.85)).toBeCloseTo(7.8, 1);
  });

  for (const palette of ["calm", "expressive"] as const) {
    it(`${palette}: every ANSI colour but black reads 4.5:1 on the frosted body over any picture and the plain canvas, at every Opacity and Dim (src/theme/terminalInk.ts)`, async () => {
      const { TERMINAL_THEMES } = await import("@/nodes/terminal/terminalTheme");
      const { LIFTED_INKS, liftTerminalTheme } = await import("@/theme/terminalInk");
      const { canvas, dimMin, terminalOpacityMin } = GLASS_SCHEMES[palette];
      const body = bodyOf(palette);
      const base = TERMINAL_THEMES[palette];
      const names = ["foreground", ...LIFTED_INKS] as const;
      let lifted = 0;
      for (const dim of [dimMin, 0.65, 0.85]) {
        const behind: Record<string, string> = {
          "white picture": blend("#FFFFFF", canvas, dim),
          "paper-white picture": blend("#F2F0EA", canvas, dim),
          "black picture": blend("#000000", canvas, dim),
        };
        for (let opacity = terminalOpacityMin; opacity <= 1.0001; opacity += 0.05) {
          const held = Math.round(opacity * 100) / 100;
          for (const plain of [false, true]) {
            const { theme } = liftTerminalTheme(base, palette, { opacity: held, dim, plain });
            for (const [ground, hex] of Object.entries(plain ? { canvas } : behind)) {
              const frosted = blend(hex, body, held);
              for (const name of names) {
                expect(contrast(theme[name], frosted), `${name} at ${held} over the ${ground}, Dim ${dim}`).toBeGreaterThanOrEqual(4.5);
                if (theme[name] !== base[name]) lifted++;
              }
            }
          }
        }
      }
      // Expressive reads on its own colours over its dark canvas; Calm's cream canvas is a light ground too.
      if (palette === "expressive") {
        for (let opacity = 0.55; opacity <= 1.0001; opacity += 0.05) expect(liftTerminalTheme(base, palette, { opacity, dim: 1, plain: true }).theme, `plain at ${opacity}`).toEqual(base);
      }
      expect(lifted > 0, "some colour is lifted over a bright picture").toBe(true);
    });
  }

  it("hands the lifted theme to every terminal, on open and live, and to a subagent's transcript, which is a terminal's body", () => {
    const registry = readSource("nodes/terminal/registry.ts");
    expect(registry).toContain("xtermOptionsFor(currentPalette(), terminalGround())");
    expect(registry).toContain("followPalette(themeStore, () => Array.from(entries.values(), (entry) => entry.term), terminalGroundFeed)");
    const subagent = readSource("nodes/subagent/SubagentNode.tsx");
    expect(subagent).toContain("terminalThemeFor(palette, ground)");
    expect(subagent).toContain("...inks(theme, done)");
  });

  // A browser's terminal says on that ground that it waits, or ended. The app's ink is dark there in the light palette:
  // the note was dark green on dark green, on the card and opened large.
  it("writes a browser's note over a terminal in the terminal's own ink, which reads where the app's inks would not", async () => {
    const { TERMINAL_THEMES } = await import("@/nodes/terminal/terminalTheme");
    const calm = cssBlock(tokens, PALETTES.calm);
    for (const ink of ["--dp-text", "--dp-text-2"]) expect(contrast(calm[ink], calm["--dp-terminal"]), ink).toBeLessThan(4.5);
    for (const palette of ["calm", "expressive"] as const) {
      expect(contrast(TERMINAL_THEMES[palette].foreground, cssBlock(tokens, PALETTES[palette])["--dp-terminal"]), palette).toBeGreaterThanOrEqual(4.5);
    }
    const note = readSource("follower/terminal/TerminalNote.tsx");
    expect(note).toContain("terminalLookFor(usePalette(), useTerminalGround())");
    expect(note).toContain("style={{ color: theme.foreground }}");
    for (const view of ["TerminalView", "CardTerminal"]) {
      const body = readSource(`follower/terminal/${view}.tsx`).split('data-terminal-body=""')[1].split("</div>")[0];
      expect(body, view).toContain("<TerminalNote ");
      expect(body, view).not.toContain("text-dp-text");
    }
  });
});
