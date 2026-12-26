import { describe, expect, it, vi } from "vitest";

// Slow under the load of the full suite: this file's tests get their own timeout.
vi.setConfig({ testTimeout: 30_000 });
import { readSource, sourceFiles } from "./cssBlocks";

/**
 * The micro-interactions' rules (docs/design-system.md, Motion and Interaction): one ease-out
 * curve, exits faster than entries, popovers from their trigger, nothing animated that the
 * keyboard set off, and under reduced motion no movement but the colour and opacity cues.
 */
const index = readSource("index.css");

/** The class string of a shadcn part, as written in its file: the first string after `data-slot="<slot>"`. */
function slotClasses(file: string, slot: string): string[] {
  const text = readSource(file);
  const at = text.indexOf(`data-slot="${slot}"`);
  expect(at, `${file} renders ${slot}`).toBeGreaterThanOrEqual(0);
  return /"([^"]*)"/.exec(text.slice(text.indexOf("className", at)))![1].split(/\s+/);
}

/** The body of the first rule whose selector is exactly `selector`, optionally inside the at-rule `within`. */
function ruleBody(css: string, selector: string): string {
  const at = css.indexOf(`${selector} {`);
  expect(at, `index.css has a rule for ${selector}`).toBeGreaterThanOrEqual(0);
  const open = css.indexOf("{", at);
  return css.slice(open + 1, css.indexOf("}", open));
}

const OVERLAYS: [string, string][] = [
  ["components/ui/dialog.tsx", "dialog-overlay"],
  ["components/ui/dialog.tsx", "dialog-content"],
  ["components/ui/dropdown-menu.tsx", "dropdown-menu-content"],
  ["components/ui/dropdown-menu.tsx", "dropdown-menu-sub-content"],
  ["components/ui/select.tsx", "select-content"],
  ["components/ui/popover.tsx", "popover-content"],
];

describe("overlays: one curve, a quicker exit, popovers from their trigger", () => {
  it.each(OVERLAYS)("%s %s enters on the house curve in --dp-dur and leaves in --dp-dur-fast", (file, slot) => {
    const classes = slotClasses(file, slot);
    expect(classes).toEqual(expect.arrayContaining(["duration-(--dp-dur)", "ease-(--dp-ease-out)", "data-closed:duration-(--dp-dur-fast)"]));
  });

  it.each([...OVERLAYS, ["components/ui/tooltip.tsx", "tooltip-content"]])("%s %s transitions opacity, scale and translate only: CSS's `all` would slide its zoom origin from the centre to the trigger", (file, slot) => {
    const classes = slotClasses(file, slot);
    // The entrance and the exit are tw-animate's keyframes; the list only keeps `all` (the initial value) off the box.
    expect(classes).toContain("transition-[opacity,scale,translate]");
    expect(classes.filter((c) => /^transition-(all|\[all\])$/.test(c))).toEqual([]);
  });

  it("scales a popover from its trigger, from 95% and never from nothing, like the menus and selects", () => {
    expect(slotClasses("components/ui/popover.tsx", "popover-content")).toEqual(
      expect.arrayContaining(["origin-(--radix-popover-content-transform-origin)", "data-open:zoom-in-95", "data-closed:zoom-out-95"]),
    );
    for (const [file, slot, origin] of [
      ["components/ui/dropdown-menu.tsx", "dropdown-menu-content", "origin-(--radix-dropdown-menu-content-transform-origin)"],
      ["components/ui/select.tsx", "select-content", "origin-(--radix-select-content-transform-origin)"],
      ["components/ui/tooltip.tsx", "tooltip-content", "origin-(--radix-tooltip-content-transform-origin)"],
    ]) {
      expect(slotClasses(file, slot), slot).toContain(origin);
    }
    // A dialog is not anchored to a trigger: it stays centred, with no origin.
    expect(slotClasses("components/ui/dialog.tsx", "dialog-content").filter((c) => c.startsWith("origin-"))).toEqual([]);
    for (const [file, text] of Object.entries(sourceFiles())) {
      expect(text.match(/\bzoom-(in|out)(-0)?(?![\w-])|scale\(0\)/g) ?? [], `${file}: start a scale at 0.9 or more`).toEqual([]);
    }
  });

  it("drops the popover's dead skin classes: the data-slot rule in index.css draws its surface", () => {
    const classes = slotClasses("components/ui/popover.tsx", "popover-content");
    for (const dead of ["rounded-xl", "bg-dp-surface-2", "shadow-dp", "border-dp-line"]) expect(classes).not.toContain(dead);
    expect(index).toMatch(/\[data-slot="popover-content"\],[^{]*\{[^}]*background: var\(--dp-surface\);[^}]*border-radius: var\(--radius-lg\)/);
  });

  it("opens a surface the keyboard asked for at once: [data-instant] runs no animation, outside any layer", () => {
    expect(ruleBody(index, "[data-instant]")).toMatch(/animation: none !important/);
    expect(index.slice(0, index.indexOf("[data-instant] {"))).not.toMatch(/@layer [\w-]+ \{[^}]*$/);
  });
});

describe("reduced motion: gentler, not zero", () => {
  it("lets the overlays fade but neither zoom nor slide, in one unlayered rule over every *-content slot", () => {
    const reduce = /@media \(prefers-reduced-motion: reduce\) \{\s*\[data-slot\$="-content"\] \{([^}]*)\}/.exec(index);
    expect(reduce, "the overlays' reduced-motion rule").not.toBeNull();
    const vars = Object.fromEntries([...reduce![1].matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
    expect(vars).toEqual({
      "--tw-enter-scale": "1",
      "--tw-exit-scale": "1",
      "--tw-enter-translate-x": "0",
      "--tw-enter-translate-y": "0",
      "--tw-exit-translate-x": "0",
      "--tw-exit-translate-y": "0",
    });
    // The opacity is left alone: they still fade.
    expect(reduce![1]).not.toMatch(/opacity/);
  });

  it("never animates a custom toast's height: the decision and resume toasts move by transform and opacity", () => {
    expect(readSource("shell/DecisionToast.tsx")).toContain("data-decision-toast");
    expect(readSource("agents/ResumeAllToast.tsx")).toContain("data-resume-toast");
    // sonner's custom toasts are its unstyled ones: `data-styled="false"`.
    expect(readSource("../node_modules/sonner/dist/index.mjs")).toMatch(/"data-styled":\s*!Boolean\(toast\.jsx/);
    const rule = /\[data-sonner-toaster\] \[data-sonner-toast\]\[data-styled="false"\]:not\(\[data-swiping="true"\]\) \{([^}]*)\}/.exec(index);
    expect(rule, "index.css's custom-toast rule").not.toBeNull();
    expect(rule![1].replace(/\s+/g, " ").trim()).toBe("transition-property: transform, opacity;");
    // The rule it narrows still moves the plain toasts' height, the stack's own collapse.
    expect(index).toMatch(/\[data-sonner-toaster\] \[data-sonner-toast\]:not\(\[data-swiping="true"\]\) \{\s*transition-property: transform, opacity, height;/);
  });

  it("fades toasts where sonner would drop every transition", () => {
    expect(index).toMatch(/prefers-reduced-motion: reduce\)[\s\S]*\[data-sonner-toaster\] \[data-sonner-toast\] \{\s*transition: opacity var\(--dp-dur\) var\(--dp-ease-out\) !important;\s*\}/);
  });

  it("keeps the controls' colour fades and stops only their press", () => {
    const button = readSource("components/ui/button.tsx");
    expect(button).toContain("motion-reduce:transition-[color,background-color] motion-reduce:active:scale-100");
    const toggle = readSource("components/ui/toggle.tsx");
    expect(toggle).toContain("motion-reduce:transition-[color,background-color,border-color] motion-reduce:active:scale-100");
    for (const file of ["button", "input", "select", "textarea", "toggle"]) {
      expect(readSource(`components/ui/${file}.tsx`), file).not.toContain("motion-reduce:transition-none");
    }
  });

  it("moves the switch's thumb on the tokens, and not at all under reduced motion", () => {
    expect(slotClasses("components/ui/switch.tsx", "switch-thumb")).toEqual(
      expect.arrayContaining(["transition-transform", "duration-(--dp-dur-fast)", "ease-(--dp-ease-out)", "motion-reduce:transition-none"]),
    );
  });

  it("lets the waiting notice fade in without its rise", () => {
    const notice = readSource("shell/WaitingNotice.tsx");
    expect(notice).toContain("slide-in-from-bottom-1");
    expect(notice).toContain("motion-reduce:slide-in-from-bottom-0");
    expect(notice).not.toContain("motion-reduce:animate-none");
  });

  it("spins a spinner only when motion is welcome", () => {
    for (const [file, text] of Object.entries(sourceFiles())) {
      expect(text.match(/(?<![\w:-])animate-spin\b/g) ?? [], `${file}: motion-safe:animate-spin`).toEqual([]);
    }
  });
});

describe("press: every pressable answers the same way", () => {
  it("presses a toggle like a button: 0.97, eased on `scale`, on the tokens", () => {
    const toggle = readSource("components/ui/toggle.tsx");
    const list = /transition-\[([^\]]*)\]/.exec(toggle)![1].split(",");
    expect(list).toEqual(["color", "background-color", "border-color", "scale"]);
    expect(toggle).toMatch(/duration-\(--dp-dur-fast\) ease-\(--dp-ease-out\)[^"]*active:scale-\[0\.97\]/);
  });
});

describe("nothing the keyboard sets off, nor what the pointer sweeps, is animated", () => {
  it("snaps the palette's selection and the fill of dense rows: no transition on them", () => {
    const palette = /const ITEM =\s*"([^"]*)"/.exec(readSource("commands/Palette.tsx"))![1];
    expect(palette).toContain("data-[selected=true]:bg-dp-accent-soft");
    expect(palette).not.toMatch(/transition|duration-/);
    const rows: [string, RegExp][] = [
      ["git/GitWindow.tsx", /"group flex h-7 items-center gap-2 px-3 text-\(length:--text-ui\)[^"]*"/],
      ["review/ReviewPanel.tsx", /const ROW =\s*"[^"]*"/],
      ["review/DiffRow.tsx", /onClick && "cursor-pointer[^"]*"/],
      ["studio/CodeWorkspace.tsx", /"flex h-7 w-full items-center gap-1 pr-2[^"]*"/],
      ["notes/NotesWorkspace.tsx", /"block w-full px-3 py-1\.5 text-left[^"]*"/],
      ["canvas/ExtensionList.tsx", /"group\/row flex min-h-10[^"]*"/],
      // The Settings menu's rows are the menu primitive's, with only their padding set here.
      ["shell/SettingsMenu.tsx", /const ITEM =\s*"[^"]*"/],
      ["shell/SettingsMenu.tsx", /const CHOICE =\s*"[^"]*"/],
      // The Settings page's section list, swept by the arrows, and its on/off rows, swept by the pointer.
      ["settings/parts.tsx", /"flex w-full min-w-0 items-center gap-2 rounded-md px-2 text-left[^"]*"/],
      ["settings/parts.tsx", /"group\/row relative isolate flex before:[^"]*"/],
    ];
    for (const [file, row] of rows) {
      const classes = row.exec(readSource(file));
      expect(classes, `${file} keeps its row`).not.toBeNull();
      expect(classes![0], file).not.toMatch(/transition|duration-/);
    }
    // And the primitive's own rows, which every menu's row and the Settings menu's come from.
    for (const [file, slot] of [
      ["components/ui/dropdown-menu.tsx", "dropdown-menu-item"],
      ["components/ui/dropdown-menu.tsx", "dropdown-menu-checkbox-item"],
      ["components/ui/dropdown-menu.tsx", "dropdown-menu-radio-item"],
      ["components/ui/dropdown-menu.tsx", "dropdown-menu-sub-trigger"],
      ["components/ui/select.tsx", "select-item"],
    ]) {
      expect(slotClasses(file, slot).filter((c) => /transition|duration-/.test(c)), `${slot} snaps`).toEqual([]);
    }
  });

  it("springs the radial ring open by its scale alone, over what it points at already, and not under reduced motion", () => {
    expect(ruleBody(index, "@keyframes dp-dial-open").trim()).toMatch(/^from \{\s*scale: 0\.84;$/);
    expect(ruleBody(index, ".dp-dial-in")).toMatch(/animation: dp-dial-open var\(--dp-dial-dur\) var\(--dp-dial-spring\);/);
    expect(index).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.dp-dial-in \{\s*animation: none;/);
    expect(Number(/--dp-dial-dur: (\d+)ms;/.exec(readSource("theme/tokens.css"))![1])).toBeLessThanOrEqual(300);
  });

  it("puts the zen and reading exit button there at once: a shortcut put it there", () => {
    expect(readSource("shell/ModeExit.tsx")).not.toMatch(/starting:/);
  });

  it("names `rotate`, `scale` or `translate` where Tailwind sets them: no transition list names a bare `transform`", () => {
    for (const [file, text] of Object.entries(sourceFiles())) {
      expect(text.match(/transition-\[[^\]]*\btransform\b[^\]]*\]/g) ?? [], file).toEqual([]);
    }
  });

  it("does not press-scale a workspace tab: it selects like a browser tab", () => {
    const tabs = readSource("shell/WorkspaceTabs.tsx");
    expect(tabs).toContain("hover:text-inherit active:scale-100");
    expect(tabs).not.toContain("active:scale-[0.98]");
  });
});


/**
 * Every component and class table of src: the chrome and the panels, and where the motion drifted outside them
 * (the canvas's own controls, the radial ring, the nodes, the notifications, lib).
 */
const CODE = /\.tsx?$/;

/** The class strings of a file: its double-quoted literals that name a utility of `pattern`. */
const classStrings = (text: string, pattern: RegExp) => (text.match(/"[^"\n]*"/g) ?? []).filter((s) => pattern.test(s));

/** Movement: what reduced motion drops. A list that names only these may stop altogether. */
const MOVES = new Set(["transform", "translate", "scale", "rotate"]);

/** The properties a class string transitions, or null when it names no transition of its own. */
function transitioned(classes: string): string[] | null {
  const list = /(?<![\w:-])transition-\[([^\]]*)\]/.exec(classes);
  if (list) return list[1].split(",");
  const named = /(?<![\w:-])transition-(colors|opacity|transform|shadow)(?![\w-])/.exec(classes);
  if (named) return named[1] === "colors" ? ["color", "background-color", "border-color"] : [named[1]];
  return null;
}

/** Row fills that keep `motion-reduce:transition-none` until their card makes them snap (rows the pointer sweeps: no transition at all). */
const ROW_FILLS = new Set(["agents/AgentRow.tsx", "agents/AgentsPanel.tsx", "loops/LoopsDialog.tsx", "notes/GroupNotesDialog.tsx", "shell/SettingsMenu.tsx"]);

describe("motion follows the input, wherever it is written", () => {
  it("moves on the motion tokens in every file: no hard-coded duration or ease on a utility, no transition-all", () => {
    const files = Object.entries(sourceFiles()).filter(([file]) => CODE.test(file));
    expect(files.length).toBeGreaterThan(400);
    expect(files.map(([file]) => file)).toEqual(
      expect.arrayContaining(["shell/CommandBar.tsx", "agents/AgentsPanel.tsx", "canvas/Canvas.tsx", "radial/RadialMenu.tsx", "nodes/note/NoteNode.tsx", "notifications/NotificationPanel.tsx", "lib/errorToast.tsx"]),
    );
    for (const [file, text] of files) {
      // Not preceded by a word or a dash: `ease-(--dp-ease-out)` holds an `ease-out` of its own.
      expect(text.match(/(?<![\w-])duration-\d+\b/g) ?? [], `${file}: duration-(--dp-dur-fast) or duration-(--dp-dur)`).toEqual([]);
      expect(text.match(/(?<![\w-])ease-(out|in|in-out|linear)\b/g) ?? [], `${file}: ease-(--dp-ease-out)`).toEqual([]);
      expect(/transition-all/.test(text), `${file}: list the transitioned properties`).toBe(false);
    }
  });

  it("keeps a colour fade under reduced motion: `motion-reduce:transition-none` only on a list that moves and nothing else", () => {
    for (const [file, text] of Object.entries(sourceFiles())) {
      if (ROW_FILLS.has(file)) continue;
      for (const classes of classStrings(text, /motion-reduce:transition-none/)) {
        const list = transitioned(classes);
        if (!list) continue;
        expect(list.filter((p) => !MOVES.has(p)), `${file}: motion-reduce:transition-[the colours] in ${classes}`).toEqual([]);
      }
    }
  });

  it("stops every press under reduced motion: an `active:scale-[…]` comes with `motion-reduce:active:scale-100`", () => {
    for (const [file, text] of Object.entries(sourceFiles())) {
      for (const classes of classStrings(text, /(?<![\w-])active:scale-\[/)) {
        expect(classes, `${file}: motion-reduce:active:scale-100`).toContain("motion-reduce:active:scale-100");
      }
      for (const classes of classStrings(text, /(?<![\w:-])scale-\[0\.9\d*\]/)) {
        expect(classes, `${file}: a held press, motion-reduce:scale-100`).toContain("motion-reduce:scale-100");
      }
    }
  });

  it("moves the camera at once for the keyboard and for CAMERA_MS otherwise: no `scrollToContent` on Excalidraw's own 500 ms", () => {
    for (const [file, text] of Object.entries(sourceFiles())) {
      const calls = text.match(/scrollToContent\([^;]*\)/g) ?? [];
      for (const call of calls) {
        expect(call, `${file}: ...cameraMotion(input)`).not.toMatch(/animate:\s*true|duration:\s*\d/);
      }
    }
    expect(readSource("canvas/viewActions.ts")).toMatch(/export const CAMERA_MS = (\d+);/);
    expect(Number(/export const CAMERA_MS = (\d+);/.exec(readSource("canvas/viewActions.ts"))![1])).toBeLessThanOrEqual(300);
  });

  it("opens at once what a request opened: every overlay a `useUiRequest` answers carries `data-instant`", () => {
    const overlay = /<(PopoverContent|DropdownMenuContent|DialogContent|PointMenu)\b/;
    const instant = /<PointMenu\b|data-instant=|<DialogContent instant\b/;
    // The rename requests edit a name where it is written: no overlay opens.
    const answered = Object.entries(sourceFiles()).filter(([, text]) => /useUiRequest\(\s*"(?!rename)/.test(text));
    expect(answered.map(([file]) => file)).toEqual(expect.arrayContaining(["agents/ArrangeLayoutMenu.tsx", "loops/LoopsDialog.tsx"]));
    for (const [file, text] of answered) {
      expect(overlay.test(text), `${file} opens an overlay`).toBe(true);
      expect(instant.test(text), `${file}: data-instant when a request opened it`).toBe(true);
    }
    // A dialog's scrim is a sibling of its content: `instant` marks both, or the scrim still fades.
    const dialog = readSource("components/ui/dialog.tsx");
    expect(dialog).toMatch(/<DialogOverlay data-instant=\{instant \? "" : undefined\} \/>/);
    expect(dialog).toMatch(/data-slot="dialog-content"\s+data-instant=\{instant \? "" : undefined\}/);
  });

  it("eases the checkbox on the house curve, not Tailwind's default", () => {
    expect(slotClasses("components/ui/checkbox.tsx", "checkbox")).toEqual(expect.arrayContaining(["transition-colors", "duration-(--dp-dur-fast)", "ease-(--dp-ease-out)"]));
  });
});
