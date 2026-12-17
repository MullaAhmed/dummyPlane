# Design system

Short rules for dummyPlane UI. Source of truth: `src/theme/tokens.css` and `src/index.css`. When this page and the code disagree, the code wins: fix the page.

## Palettes

Three palettes. Each is two colours: a ground (the canvas) and an ink.

- `calm`: light. Cream ground, deep green ink.
- `expressive`: dark. Near-black ground, off-white ink. Default when no palette is set (`:root`).
- `glass`: dark. A picture for the ground (a built-in gradient or the user's image, under a scrim of its near-black canvas), off-white ink, the panes frosted glass over it. Chosen in Settings > Themes, with its Background (see Token roles, Glass).

The ink writes the text and is also the accent: `--dp-accent`, `--dp-accent-ink`, `--dp-secondary` and `--dp-draw` all take its value. Everything else is a quiet step of the two:

- Surfaces and cards are the ground a step lighter or darker.
- Hairlines, hovers and the selection are the ink at a low alpha.
- The second and third text roles are the ink a step toward the ground.
- Only the status colours (`--dp-wait`, `--dp-ok`, `--dp-danger`), `--dp-on-role` and `--dp-on-wait` stand outside the two.

No glows and no coloured shadows. Depth is surface steps and edges: a hairline, and on a surface stacked on another in the dark palettes the stronger line (see Token roles).

Every palette defines the same token names. Never add a token to one palette only.

## Token roles

Surfaces, from back to front:

- `--dp-canvas`: app background. The dot grid (`--dp-dot`) sits on it.
- `--dp-surface`: panels, dialogs, menus. Base for cards.
- `--dp-card`: nested cards and rows inside a surface.
- `--dp-field`: input fill.
- `--dp-hover`: hover and subtle fill.
- `--dp-tray`: faint ink fill for trays and wells. Defined in each palette; no component reads it yet.
- `--dp-tab-on`: fill of the active tab.
- `--dp-selection`: selected text (`::selection`), under the ink: 28% ink in `calm` and `expressive`, so the text keeps 4.5:1 on every ground. xterm, the code editor and Excalidraw draw their own.

In the calm and expressive palettes every surface is opaque, with one exception, the user's choice (2026-12-11): the radial menu's dial, drawn after Open Tangerine's wheel, is glass. Its wedges and its hub blur what lies behind them (`--dp-dial-glass`, `blur(16px) saturate(1.5)`, the `.dp-dial-glass` rule in `index.css`) under a translucent tint of the palette, and the 4 px gaps between the wedges and round the hub show it plain. Its colours are its own tokens, a quiet step of each palette's two colours, at 62% to 80% (a greyed wedge 94% in calm, whose terminals are dark): `--dp-dial-wedge` (a wedge at rest), `--dp-dial-wedge-off` (a greyed wedge, nearer the canvas), `--dp-dial-hub`, `--dp-dial-edge` (the ink at a low alpha along each wedge) and `--dp-dial-shadow` (the float shadow's colour in calm, none in the dark palettes). The wedge pointed at is the opaque accent. Nothing above the dial may carry a filter, an opacity under 1, a mask or a clip: it would become the blur's backdrop root and the glass would blur nothing (`structure.test.ts` keeps this the one blur, `RadialMenu.test.tsx` the dial's ancestors clear). Outside the Glass palette there is no other glass, no other blur and no transparency setting. `.dp-glass` and `.dp-glass-strong` survive as class names for the rails and bars that already use them, and both draw the same raised surface: the `--dp-surface` fill, a `--dp-line` hairline and `--dp-float-shadow`.

**Glass, the user's palette (2026-12-17).** The third palette is glass throughout. Its ground is a picture (`src/app/ground.ts`): one of four built-in gradients (`--dp-ground-aurora`, `-dusk`, `-tide`, `-graphite`, shared tokens chosen by `data-ground` on `<html>`) or the user's image, which Rust copies into the app's data folder (`src-tauri/src/commands/background.rs`) and the page shows from a `blob:` URL; the settings keep its bare name (`ui.ground`), never a path or a data URL, and an image that cannot be read gives way to the default ground with a console warning. One fixed layer under everything draws it (`.dp-ambient::before`, `index.css`): the picture, a scrim of the canvas colour over it (Dim, `--dp-ground-dim`, never under `GROUND_DIM_MIN` 35%) and its own blur (Blur, `--dp-ground-blur`, a picture only). It is the panes' sibling, never their ancestor, so nothing above a pane becomes its backdrop root. The panes are the rails and bars (`.dp-glass`, `.dp-glass-strong`), menus, popovers, lists, dialogs, toasts, the Settings page, the empty canvas's words and the nodes' frames: `--dp-glass-pane` (the canvas a step lighter at 85%) over `--dp-glass-blur` (`blur(20px) saturate(1.5)`; the nodes, which re-blur on every frame of a pan, `--dp-glass-blur-node`, 12 px), a hairline of light (`--dp-glass-edge`; what floats keeps the dark palettes' `--dp-line-strong`) and a line of light along the top (`--dp-glass-light`); what floats adds one neutral shadow (`--dp-glass-shadow`). Inside a pane `--dp-surface`, `--dp-card` and `--dp-terminal-head` become thin tints of the ink (`--dp-glass-inner`, `-inner-2`), so a card lifts off the glass; what must hide what scrolls under it (a sticky head, a list's scroll arrows, a slider's thumb) takes `--dp-glass-solid`, and a pane inside a pane does too, as its blur would see only its parent. A terminal's frame is clear: its head and foot are panes, and a subagent's head too. Their bodies (a subagent's transcript is one) are frosted apart, behind one gate, `frostsTerminals` (`src/nodes/terminal/frost.ts`, Glass alone for now), which `applyTheme` writes as `data-terminal-frost` on `<html>`: `--dp-terminal` at the opacity the user sets (`--dp-terminal-opacity`, 85% unless set) over `--dp-glass-blur-node`. xterm paints no ground there (`allowTransparency`, its background at alpha 0, taken live on a palette change), only its cells' own colours, the selection and the cursor; a patch of its WebGL renderer keeps faint text and links off opaque boxes (`webglFrost.ts`). `legibility.test.ts` holds the terminal's ink at 4.5:1 over a white picture at 50% and 85%. The five ground tokens stay opaque hexes in Glass too, for what stands outside a pane (a group's label, Excalidraw's own islands, the corner widget) and for xterm and the exports. Legibility first: `legibility.test.ts` holds every text role, the accent's ink and the status colours at 4.5:1 (a control's boundary at 3:1) on a pane, a surface, a card and a selected row inside it, over a white picture under the least Dim. `--dp-text-3` and `--dp-danger` are a step lighter than expressive's for it.

Lines and shadows:

- `--dp-line`: borders and dividers.
- `--dp-line-strong`: a control's own boundary (Input, Textarea, the Select trigger), and in `expressive` also the edge of a surface stacked on another (menus and sub-menus, popovers, selects, dialogs, toasts), which has no shadow there: the ink at 60% in `calm` and 40% in `expressive`, 3:1 or more on every ground, where the hairline reads about 1.2:1. Never a divider.
- `--dp-shadow`, `--dp-float-shadow`: elevation for dialogs, menus and floating bars. A small neutral shadow in `calm` only; no visible shadow in the dark palettes (`0 0 #0000`).
- `--dp-scrim`: veil behind dialogs and sheets. Flat, nothing blurred behind it. Per palette.

Text:

- `--dp-text`: primary text. Titles, values, active labels.
- `--dp-text-2`: secondary text. Labels, helper text, menu items.
- `--dp-text-3`: tertiary text. Hints, idle state, metadata.

Accent:

- `--dp-accent`: fills, focus ring, primary buttons, selection.
- `--dp-accent-ink`: accent used as text. Same value as `--dp-accent` in every palette; write text with it so a palette can split the two.
- `--dp-accent-soft`: tinted background for selected rows. A selected row also turns on `dp-on-soft` (`index.css`), where it turns selected (`data-[selected=true]:dp-on-soft`, or beside its `bg-dp-accent-soft`): every `text-3` inside steps up to `text-2`, since `text-3` falls to 4.2:1 on the tint. Danger on the tint is `--dp-danger-on-soft`.
- `--dp-on-accent`: text drawn on an accent fill. It is the ground colour.
- `--dp-secondary`: accent for chrome and links. Same value as the ink.
- `--dp-draw`: the ink for drawing on the canvas (the pen). Defined in each palette; no component reads it yet.

Status:

- `--dp-wait`: waiting or attention state.
- `--dp-ok`: success or live state.
- `--dp-wait-mark`, `--dp-ok-mark`, `--dp-danger-mark`: the status hues as marks (a status dot, the rail's waiting pip, a toned progress fill): the palette's own value, which the glass never lifts. In Glass, `src/theme/glass.ts` lifts `--dp-wait`, `--dp-ok` and `--dp-danger` toward the text as the panes clear, so text keeps 4.5:1; a mark keeps its hue, and at the Opacity floor (50%) still reads 3:1 over the brightest picture.
- `--dp-danger`: errors and destructive actions.
- `--dp-on-role`: text drawn on a role colour (a group's role). One dark ink, the same in every palette.
- `--dp-on-wait`: text drawn on the `--dp-wait` fill (the waiting count on the Agents button). Per palette: calm's cream ground (its wait is dark), the dark ink in the other two. At least 4.5:1.
- `--dp-danger-on-soft`: danger written on the selection's tint (a selected row's `D` and `−N`). Danger mixed 70% with the ink, defined once in the shared block: at least 4.5:1 on the tint, where danger itself falls to 4.1:1 in expressive.

Terminals:

- `--dp-terminal`, `--dp-terminal-head`: terminal body and header.

Terminals stay dark in every palette. What xterm draws inside them is `src/nodes/terminal/terminalTheme.ts`, one full theme per palette (no xterm default left):

- Text, cursor and selected text: the palette's light colour (calm's cream, the off-white of the other two). `white` and `brightBlack` (dim text) are that colour a step and two steps toward the terminal's body; `black` is the body a step lighter.
- The six hues are tuned per palette in OKLCH (calm earthy and low in chroma, expressive matched to its status colours). Red, green and yellow sit within 10° of the hue of the palette's `danger`, `ok` and `wait`.
- Every ANSI colour but `black` reads at 4.5:1 at least on the body, `brightBlack` included, and the selected text at 4.5:1 on the selection. `terminalTheme.test.ts` checks it, with the hue bands and the gaps that keep the six apart.
- A palette switch recolours every open terminal at once. A subagent's transcript (`SubagentNode`) uses the same theme.
- Claude Code's own colours (its prompt, accents, panels, diffs) follow too: a Claude terminal's `--settings` names `custom:dummyplane`, Claude's ANSI-only dark theme (`src-tauri/src/agents/claude_theme.json`, written to `<Claude folder>/themes/`), so it draws in the 16 colours above. Its panels move from `brightBlack` to `black` and its diff lines to dark 256-colour greens and reds, keeping the text at 4.5:1 on them; `claudeTheme.test.ts` checks it. A theme the user set in their own settings wins.

Code editor:

- The editor (the Code Studio, the notes) draws code with `src/studio/syntaxTheme.ts`, one highlight style per palette, never One Dark or CodeMirror's default (made for other grounds).
- Its six hues are the terminals', each kept at its OKLCH hue (within 2°) and stepped in lightness for the editor's own grounds: at least 4.5:1 on the surface, the active line and the accent's tint (a search match, the line reached, a selection off the caret line). On the caret's line inside a selection, where the hover stacks on the tint, they read about 4.1:1. Operators and punctuation are `text-2`, comments `text-3` in italic, errors `danger`.
- Caret, selection, active line, gutter and matched brackets are tokens. A palette switch recolours an open editor at once, between the two dark palettes too. `syntaxTheme.test.ts` checks it.

## Contrast

Text tokens meet WCAG AA on `surface`, `card` and `canvas`.

- Body text, `text-2` and `text-3`: at least 4.5:1.
- Large text and UI parts: at least 3:1.
- Status tokens and `accent-ink`: at least 4.5:1 on each surface.
- On the selection's tint (`accent-soft` over a surface or a card): `text`, `text-2`, the lifted `text-3` and `--dp-danger-on-soft` at least 4.5:1.
- On a fill: `on-accent` on the accent, `on-wait` on the wait fill, at least 4.5:1.
- Text over a terminal's dark body sits on a surface card (as `ToolsUnavailable` does) or in the terminal's own inks (`terminalTheme.ts`): the text roles are the ink, which is calm's green, 1.3:1 on calm's body.
- On an inverse surface (the tooltip: `bg-foreground text-background`, the ink under the canvas colour) a quiet line is the canvas colour at 85% (`text-background/85`), at least 4.5:1 in every palette. Never `text-dp-text-3`, which is no ink there, and never an opacity.
- Tests: `src/theme/legibility.test.ts` computes these pairs from `tokens.css`.

Check any new pair with a contrast tool before use.

## Radius

Use the scale. Never hard-code a pixel radius.

- `rounded-sm` (`--radius-sm`, 6px): chips, tags, keycaps.
- `rounded-md` (`--radius-md`, 8px): controls. Buttons, inputs, menu rows.
- `rounded-lg` (`--radius-lg`, 12px): cards, menus, popovers, toasts.
- `rounded-xl` (`--radius-xl`, 16px): panels, dialogs, windows.
- `rounded-xs` (Tailwind's own, 2px): marks and the small parts of a chart. A failed agent's square (`StatusDot`), a chart's bars, keys and focus ring, the tooltip's arrow. Not a card, a panel, a dialog or a button.

Nested radius: inner = outer minus the padding, never below 4px.

## Type

- Font: Inter Variable for UI, JetBrains Mono for code and terminals, and for figures (counts, sizes, durations, ids), which it sets tabular.
- Section labels: `.dp-label`. 12px, medium, sentence case, `text-dp-text-2`. Do not resize it where you use it.
- Scale: `text-xs` (12px), the UI step (13px), `text-sm` (14px). Write the step `text-(length:--text-ui)`, never `text-ui` (`cn` reads that as a colour and drops it beside `text-dp-text`) and never `text-[13px]`. Menu rows, tabs, node titles and small buttons use it. No arbitrary pixel size, and nothing under 12px.
- Roles (audit 3, D-1a and D-1b). Reading text is what a person reads as a sentence: a question, a decision, a description, a dialog's body, a setting's hint, an error's next step, a toast's description. It is 13px (`text-(length:--text-ui) leading-5`, 400): `SETTING_HINT`, `TOAST_CLASSES.description`, `InlineProblem`'s next step, a dialog's description (13px or 14px, `text-sm` stays allowed), a Fleet's or an agent's note. Rows and meta are 12px (`text-xs`): counts, paths, times, a label's second line, an empty or loading line, a footnote, and the Edit panel's dense rows. Lists, tabs, inputs and selects are 13px in every window: the file lists of Git, Review, Studio and Notes, the soft tabs, `Input`, `Textarea` and the select's trigger. Code is 12px in a diff and a file preview, 13px in the editor. Figures and code are mono, tabular; the words around a figure are not (`Figures`).
- Node chrome at a distance: a node scales with the canvas, so its text would render at 6px to 8px when a team is watched at 50% to 70%. The chrome's own text (a header's name and state, a foot's status line: `dp-chrome-text`) is written larger by the zoom's inverse, 12px up to the cap of 21px, so it renders at 10.5px or more (`--dp-chrome-floor`, `--dp-chrome-cap`) down to 50% zoom, its status dot growing with it; the rows keep their heights (36px, 32px). Below 50% the chrome shrinks with the canvas again: read a team that small in the Agents lane. The zoom reaches each node as `--dp-zoom`, in steps of 0.05 (`NodeHost`). The thresholds are tuned by eye in the app.
- Body: reading text 13px to 14px, never 12px. Keep line length short in menus.
- Headings: weight 600 at most. Avoid 700 for chrome.

## Spacing

- Use Tailwind spacing steps (4px grid).
- Menu items: 32px high (`min-h-8`), 13px text (`text-(length:--text-ui)`), an 8px gap after the icon.
- Dialog body: 16px to 20px padding.

## Heights

Controls share one height scale. The `Button` sizes:

- `sm` and `icon-sm`: `h-7`. Dense toolbars and menus.
- default and `icon`: `h-8`. Buttons and inputs.
- `lg` and `icon-lg`: `h-9`. Primary actions in dialogs.
- `xs` and `icon-xs`: `h-6`, still in use. Off the scale above, kept for inline chips and compact controls (about 40 call sites). Use them only there; for a standalone control pick `sm`, default or `lg`.

## Motion

Tokens live in `tokens.css`:

- `--dp-ease-out: cubic-bezier(0.22, 1, 0.36, 1)`. Default for every entrance and press. Tailwind's `ease-out` reads it.
- `--dp-dur-fast: 150ms`. Presses, hovers, tooltips.
- `--dp-dur: 200ms`. Popovers, menus, dialogs.

In class names write `duration-(--dp-dur-fast)` or `duration-(--dp-dur)` and `ease-(--dp-ease-out)`. Never a literal `duration-150`, `ease-out` and the like.

Rules:

- Keep UI motion under 300ms.
- Never animate keyboard-driven actions.
- Never use `ease-in` on UI elements.
- Never start scale animations from `scale(0)`. Use `0.9` or higher with opacity.
- Popovers scale from their trigger. Dialogs stay centered.
- Use transitions for interactive state. Keyframes only for one-shot effects.
- What a go-ahead puts on the canvas (the mission's board, its Manager, its team) comes in once: `.dp-enter`, `--dp-dur` from opacity 0 and scale 0.98, each node `ENTRANCE_STAGGER_MS` (40ms) after the one before in the order they are made, at most six beats (`canvas/entranceSignal.ts`); under reduced motion the fade alone. A node shown again later plays nothing.
- List transitioned properties. Never use `transition-all`.
- Under `prefers-reduced-motion`, drop movement. Keep colour and opacity cues.
- Exits are quicker than entries: overlays enter in `--dp-dur` and leave with `data-closed:duration-(--dp-dur-fast)`.
- What the keyboard opens appears at once. A menu or popover a request opened (the palette, a shortcut) carries `data-instant`, which runs no animation; the radial ring opens with none; its wedges stop easing while the arrows turn it (`data-keyboard`). A level of the ring, opened by the pointer, brings its wedges in with a scale from 0.95 of their group and a fade of each wedge over `--dp-dur-fast` on the one curve (a fade alone under reduced motion; never a fade of the group, which would stop the glass); the wedges it replaces go at once, and from the keyboard it is there at once (`data-instant`). The wedge pointed at takes the accent (the danger fill for one that ends something), moves 4 px out and grows 2.5% from the hub over `--dp-dur-fast`; under reduced motion it only changes colour.
- The camera follows what asked for the move (`cameraMotion`, `src/canvas/viewActions.ts`). A move the keyboard asked for (a shortcut, the palette) is instant. One the pointer asked for (the rail, the radial ring) or the app (a node added out of sight) glides for `CAMERA_MS` (300ms), never Excalidraw's 500ms. Under reduced motion every camera move is instant.
- A dialog a command opened (the palette, a shortcut) takes `instant` on `DialogContent`: `data-instant` on its content and its scrim, so it shows and leaves at once. A dialog a click can open too passes it only when a command asked (the loops and troubleshooting dialogs, the Fleet agent choice). The update dialog and the confirms that close an agent, a group or a fleet do not take it yet: they ease in.
- Rows the pointer sweeps (file lists, diff lines, the tree) and selections the arrows move (the palette) snap: no transition on them.
- Tooltips share the app's one provider: after the first hint, its neighbours open at once and unanimated.
- Reduced motion, in `index.css`: overlays (every `[data-slot$="-content"]`) fade with no zoom or slide, toasts fade, the waiting dot breathes slower and shallower, a wire is lit for the message's length instead of a light running along it, and a control's press stops (`motion-reduce:active:scale-100`) while its colour still eases.
- The waiting dot is a dot inside a thin ring (an outline, off the layout): the one state that asks for the user reads without its colour or its motion.

## Interaction

- Hover: subtle fill from `--dp-hover`. Never change layout.
- The radial ring's keys, one model for the ring and every level of it, all kept from the terminal behind while it is open, acting or not: Right and Down turn clockwise, Left and Up the other way (empty places are skipped); Home goes to the top place; Enter and Space run the chip pointed at, or open its level; Escape and Backspace go back one step (Escape closes the ring from the ring itself, Backspace never does; a held key goes back one step only); Tab and Shift+Tab close it. Nothing pointed at, or a greyed chip: nothing happens. A level opened by the pointer starts unarmed under it: a double click never picks, and a chip lights once the pointer has moved 6 px. Hover never opens a level; a slide held on a chip for 180 ms does, once.
- Focus: `focus-visible:ring-2 focus-visible:ring-dp-accent/70`, at least 3:1 on the canvas, the surfaces and the cards in every palette (`/50` fell to 2.6:1). Show on keyboard focus only, at once: never name `box-shadow` in a transition list, or the ring fades in.
- Destructive focus: `focus-visible:ring-dp-danger`, the full colour (`/20` was 1.3:1).
- Menu and select rows: the pointer gets the `--dp-hover` fill; the keyboard also gets `focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-dp-accent/70`, since a 6% fill is 1.1:1. No transition on either.
- Tests: `src/theme/focus.test.ts` computes these ratios from `tokens.css` and reads the alphas from the components.
- Where the keyboard goes: a launch the person asked for gives the new terminal the keyboard and arrives in place (`arriveLaunched`, `src/agents/arrivals.ts`, which is `arrive` with `moveView: false` in `src/canvas/arrive.ts`): `arrive` leaves the view as the launch made it, and Canvas does not bring the terminal to 100% for it (`arrivedInPlace`), so the person keeps their zoom. Ctrl+Tab and Go to bring a terminal to 100%, and so do the install terminal and the installed toast's Launch. A surface that closes gives it back to what opened it (`src/lib/focusReturn.tsx`): a dialog through `closeAutoFocusTo`; the git window, the review panel and the Agents panel through `returnFocus`, with the opener `useOpener` kept; the palette to the element it was opened from. A menu's item stands for the menu's button. Unless something else took the keyboard meanwhile: a terminal a launch gave it to, a field, a click elsewhere.
- A preset of the Presets pop-up starts an agent from it: a press drops the terminal in the middle of the work area, a drag drops it where it is let go on the canvas (anywhere else, nothing). Both arrive in place, as a launch the person asked for. The drag is the app's own (`src/agentPresets/presetDrag.ts`, like a Kanban card's): Excalidraw never takes it. The pop-up goes once an agent has started (a press, or a drop the canvas took); a drag that ends elsewhere leaves it open. Without a canvas on screen the rows are greyed by their ink, the line over the list saying why.
- A hint opens on hover, and on focus only after Tab, Shift+Tab or an arrow (`TooltipTrigger`), never on a focus the app hands back, which would leave it over what it names. A blur closes it.
- Press: buttons scale to `0.97` on `:active`. Ease it on `scale`, not `transform` (see Node chrome).
- Disabled: `opacity-50` and `pointer-events-none`, unless the row or control carries a reason, beside it or in its hint (a menu or palette row, a greyed router switch): then it is greyed by its ink, `text-dp-text-3` (4.5:1), never by opacity, which took the reason to about 2.4:1. Precedent: Send (`disabled:text-dp-text-3 disabled:opacity-100`).
- Touch: hover styles are not gated behind `(hover: hover) and (pointer: fine)` today (a desktop app, mouse first). Gate any new hover-only effect that a touch screen could stick on.
- Hints: a control names itself in the app's `Hint` tooltip, never in a native `title`. A greyed control takes neither the pointer nor the keyboard, so its hint goes on a wrapper (`GreyedHint`, `src/shell/GreyedHint.tsx`). The two chevrons on the canvas (a group label's fold and its menu) keep a native `title`: no tooltip over the canvas. A native `title` also stays on text that truncates, for its whole value (a path, a commit subject).
- Node controls: a node's controls (its header's buttons, an agent's foot, a Fleet's mission panel, a minimized card's Expand) take a press whether or not the node is active, with the selection tool (`src/canvas/liveControls.ts`, `src/theme/excalidraw.css`): the press activates the node without selecting it or moving the view, and the keyboard stays on the control. The rest of an inactive node, a drawing tool's press and the wheel (a text field's own aside) stay the canvas's. Only the active node is in the Tab order (`src/canvas/tabStops.ts`). A terminal's or a Fleet's Edit is its header's pencil (`EditButton`), and Excalidraw's link bar never shows on a dummyPlane node.
- A hint may name only a key that a test ties to a registered shortcut (`FUNCTIONS_SHORTCUT`, `src/commands/launchRoutes.test.ts`): never a key the app does not answer.

## Surfaces and layers

- Menus, popovers, selects, toasts: opaque `--dp-surface` (Glass: a frosted pane, see Token roles), radius `lg`, `--dp-shadow`. The edge is the hairline in `calm`, whose shadow sets the surface apart, and `--dp-line-strong` in `expressive`, which has no shadow (`index.css`, under `:root[data-theme="dark"]`; a sub-menu too).
- Dialogs: opaque `--dp-surface` (Glass: a frosted pane), radius `xl`, veil from `--dp-scrim`, the same edge as the menus.
- Raised bars and rails: `.dp-glass` or `.dp-glass-strong` (the same opaque look, see Token roles). Panels, work windows and nodes keep the hairline in every palette.
- The shadcn parts set this once, through `data-slot` rules in `index.css`. Do not re-set the fill, border or radius on a dialog or menu.
- Overlays stay inside the window and below `OVERLAY_TOP` (the title bar's 38px plus an 8px gap), 8px from its other edges (`src/shell/overlayBounds.ts`). A menu, popover or select flips, shifts and caps its height by `OVERLAY_COLLISION_PADDING`, which the primitives set: a call site passes no `collisionPadding` of its own. A dialog is never taller than the window less 46px above and below (centred); the radial ring's centre keeps under the title bar too. At 960×600 a tall one scrolls inside these bounds.
- A tall dialog puts its middle in `DialogBody` (`src/components/ui/dialog.tsx`), which scrolls between a header and a footer that stay in view. A dialog without one scrolls whole.
- Where a surface stands and the layer it takes: see Layer zones.
- A list a UI request opens at a point of the window (the layouts of "Arrange as…", the agents of "Other agent…" and of a group's "Add an agent") is a `PointMenu` (`src/agents/PointMenu.tsx`) of the shared dropdown menu, its rows `POINT_MENU_ROW`: a line of the UI step, the ticked row under the keyboard first, and `data-instant`, like any menu a request opens.

## Layer zones

The window is cut into fixed zones, and each floating surface stands in one. The zones' numbers are in `src/shell/layout.ts` (the overlays' in `src/shell/overlayBounds.ts`), and `src/shell/layout.test.ts` holds the code to them. Sizes are CSS px.

- One inset, `FLOAT_INSET` (12px): what a floating surface keeps from the window's edge, from the bars and from its neighbour.
- The top row is the title bar (38) and the workspace tabs (34), 72 in all (`TOP_ROW_HEIGHT`). The bottom band is the 12px gutter and a one-line command bar (48), 60 in all (`BOTTOM_BAR_HEIGHT`; the bar grows with its lines). The git chip and the zoom control stand in the band, on the gutter.
- Two rails, one each side, 46 wide and 12 in: the tool rail on the left (canvas only), the activity rail on the right. Each takes 70 from its side (`RAIL_ROOM`).
- The right lane is 336 wide (`LANE_WIDTH`: the Agents panel's width). Its right edge is 70 from the window's, one inset left of the activity rail (`LANE_RIGHT`). Its top is 84, one inset under the bars (`LANE_TOP`), and its foot 72, one inset above the command band (`LANE_BOTTOM`).
- The lane has one occupant: the Agents panel (`useLaneOccupant`, `src/shell/lane.ts`). The Presets panel is not in it: it is a pop-up beside its rail button, below. A work window that opens (the review panel, the git window, Code Studio, Notes, Settings) folds the Agents panel to its rail badge. The Agents panel that a window folded comes back when the last window has gone, as it was (its filter too); one the person opened or closed since is left. Below 1,100px a window starts with the Agents panel folded, and that is not saved (`src/agents/panelFold.ts`, `agentsPanelState.ts`).
- A terminal's or a Fleet's Edit panel is no occupant: it stands beside its node, in the work area (`besideRect`, `src/canvas/panelPlace.ts`). On the node's right, else its left, its top on the node's. It never covers the node's header, where the pencil that opened it and folds it stands: when neither side has room (a 720px terminal at 100%), it stands over the node's body, its right edge on the node's, one gap under the header (36px, `NODE_HEADER_HEIGHT`, as it shows at the zoom), or above the node when less than 200px would show under the header and more shows above. It keeps one inset under the bars and above the command band, clear of the rails and left of an occupied lane. It follows the node as the view pans and zooms, and stays on the work area's edge when the node goes past it. The Agents panel and the Edit panel never fold each other. A work window that opens folds the Edit panel to the pencil in its node's header, since the window would hide it; a folded Edit panel stays folded until its node's pencil opens it again.
- The notifications, the Presets and the usage popovers open from their buttons: the notifications left of the bell, on the activity rail, their top on the bell's; the Presets pop-up the same, left of its button, its top on the button's (`src/agentPresets/PresetsPanel.tsx`; a press on a preset, or its drop on the canvas, closes it, and Settings opening closes it too; while a preset is dragged it lets the pointer through, so a drop on the strip it covers still reaches the canvas); the usage detail under the meter, its right edge on the meter's. The gear's menu opens from its rail button.
- The Memory tab (`MemoryWorkspace`, `src/memory/`; docs/design/memory-panel.md) is the project's notes tab, grown to hold what every agent of the project should know: the rail's book button and the palette's Memory open it, and a tab created as "Notes" reads "Memory". Its bar (40 high: the book, its name, which only a screen reader hears below 42rem of the tab's width) holds its views in the line look, their underline on the bar's own hairline, since they head the whole tab: Overview, Instructions, Learned, Notes (Suggestions after them). Only the view on screen is mounted, and the tab opens on the one it was left on (the Overview the first time; Notes when a note was left modified). Overview and Instructions are reading columns, centred; Learned and Notes are tools, each under a 40 px bar of its own whose search stands over a 260 px rail. The Overview says in one sentence what a new agent starts with, gives each part a ruled row (its glyph, its name and what it holds, its figures in `Figures` at the right, a chevron) that opens it, and lists the facts a launch reads beside them from 56rem. Instructions is this project's, then every project's, one over the other: each a heading (`GROUP_HEADING`) with its save state in words and Edit / Preview as soft tabs, the field as tall as its text from eight lines (the preview is the note reader, inset in a hairline box), where the text is kept, and under it how much of that field a launch reads (in the text's ink when it is cut); a line over both counts the two against the 4,000 a launch reads. Learned is a rail of subjects (All, then the fullest first, its counts in mono following the search, the picked one in the accent's tint, a pencil on hover renaming or merging it in place) and the facts in two ruled parts, "Read at launch" and "On request", each a heading with its count and its rule in 12px; the newest or the oldest first (a choice toggle in the bar). A fact is a compact row: its own first words in the text's ink at 500, the rest in the quieter ink, two lines at rest with "Show all" where it runs past them, code and paths in mono, then its subject (under All), who saved it, the day and an age past 90 days in 12px; Edit, Move (a menu of the other subjects) and Delete show on hover and focus, as an agent row's actions do. A fact saved since the last look is 600 and wholly in the text's ink, once, with the words for a screen reader; editing is in place (Escape gives it up, the keyboard back on its pencil) and a delete or a move is undone from its toast. Its empty pane is the Settings page's `EmptyPane`, with the way to the instructions.
- In a project, Settings is a workspace tab of its own, as Notes is (`SettingsWorkspace`, `src/settings/SettingsPage.tsx`): created the first time it is opened (the gear's *All settings…*, `Ctrl+,`, a link to a section), selected after, and closed from the tab strip like every tab. It takes the Notes page's frame, and behaves as the Notes tab does: it folds the Agents panel (`openWorkWindows`) and closes the Presets pop-up, the canvas's floating bars are not drawn on it, the git window and the review panel open over it, Go to agents that ask may take the person away from it, and the gear stands lit (`aria-current`) while it is on screen. Opened, it gives the chosen section's row the keyboard once it is drawn, unless something else took it meanwhile; shown from the tab strip or with `Ctrl+Tab`, it leaves the keyboard where it was. The section shown last is the one it opens on. No canvas is drawn under it: an install or a preset's start from it (a missing plugin's Install, the Presets pop-up) brings the last canvas back first and runs there, and the Canvas section's scene files (export, import, PNG) bring the last canvas shown back first and act on it once it is drawn, as Code Studio's Insert does (`canvasOnScreen`), and Auto-arrange turned on there tidies a canvas at its next node opening or closing, not at once.
- With no project open (Home draws it: `App`, beside `HomeScreen`; a gear in Home's title bar, `Ctrl+,` and the palette open it there, and the gear closes it, and the per-repo sections say "Open a project"), or when the project's tab could not open, Settings is the floating page (`SettingsPage`, the same sections). It stands where the Notes page does, the whole work area: one inset under the bars (`LANE_TOP`), 12 from the window's left and bottom, its right edge on the rail's room or beside an occupied lane where it fits (`useWorkWindowPlace`). It stands over whatever tab is open (the canvas stays mounted under it: Auto-arrange acts on it), on the work windows' layer (20), and is one of them: it folds the Agents panel and the Edit panel (`openWorkWindows`) and the corner's pill and notice are inert under it. It registers with `useKeepToastsOff`, and as it spans the work area the toasts take the bottom band, over its foot (see the toasts below). The canvas's floating bars (the tool rail, the command bar, the git chip, the zoom) are not drawn while it is open, as on the Notes page: the tool rail unmounts, the others are `hidden`, so the command bar keeps a draft being written. It shares the work windows' place with the review panel and the git window: the one opened last stays, the other closes. It closes when another workspace tab is shown, when the project closes, and when something gives the canvas the keyboard (Ctrl+Tab, Go to, a row of the Agents panel: a `focusin` inside `[data-canvas-view]`, Excalidraw's own container aside). The waiting agents wait for it as for a dialog: Go to agents that ask does not take the person away from it (`followWaiting.ts`).
- The lane is reserved only while it has an occupant. The work area is the window less the top row, the bottom band, the rails and, then, the lane: 72 above, 60 below, 70 left, and 70 right (`RAIL_ROOM`) or 418 (`LANE_ROOM`: the rail's 70, the lane's 336 and an inset) while the lane is occupied. `--dp-lane-room` publishes the right inset. Ctrl+Tab and Go to bring a terminal to 100% centred there, fits frame it and launches drop it (`workArea`, `currentWorkArea`); one wider than the area keeps its left edge on the area's. A Go to target is centred clear of the open lane, and its neighbour may stand partly under it. A launch the person asked for arrives in place, as Interaction says: its terminal is added by `addTerminal`, which scrolls to it only when it is out of sight, at the zoom the view has and centred in the work area (`revealNode`, as for a new note). In sight is the window under the bars less an occupied lane, the rails not counted. A node only the lane hides moves the view too, unless that would take the active node, the one the person was at, out of sight. A terminal nobody asked for (a mission's agent, a sub-agent) neither moves the view nor takes the keyboard, and is placed out from under an occupied lane. So is a go-ahead's board and its Manager (`boardSpot`'s `avoid`), whether or not the view then shows them: left of the lane, not behind it. The Show of a notice that something arrived on its own pans to it at the zoom the person has (`arrive` with `keepZoom`), never to 100%: a launch keeps the person's zoom, and so does the way to what it made.
- The review panel and the git window stand from the lane's top to its foot (84 and 72), at most 920 wide and no nearer than 108 to the window's left edge (`WORK_WINDOW_MAX`, `WORK_WINDOW_LEFT`). The Code, Notes and Settings workspaces take the same top and right, and run down to one inset above the window's foot (they have no command band). While the lane is occupied they all start beside it, on `LANE_ROOM`, if they keep 400 there (`WORK_WINDOW_MIN`: at the 960px minimum 434 remain). Narrower, they keep their place on the rail's room and the occupant stands over them (`workWindowPlace`, `useWorkWindowPlace`).
- The z scale is one stacking context, the project view's (`Z`): 10 canvas furniture (a drawing's panel, a terminal's Edit panel, the loops pill, the waiting notice); 20 work windows; 30 the lane's occupant (the Agents panel), with the bars and the rails (it never meets them); 40 the placement and link modes, and a panel's crash notice; 50 overlays (menus, popovers, selects, dialogs, tooltips). The radial ring stands at 45. The toasts stand over all of them: Sonner sets its own z-index.
- The most recent surface is on top. A work window that opens folds the occupant, so the occupant is always newer than an open window: where the window cannot start beside the lane, the lane (30) stands over it (20). It folds an open Edit panel too, which stands on the canvas (10), under the windows. The popovers and every overlay stand over all of them.
- The bottom left corner is one stack on one set of numbers. The git chip stands on the gutter, in the band. The loops pill, 32 tall and 12 from the left, stands above the band (`LOOPS_PILL_BOTTOM`, 68). The waiting notice, 260 wide and 70 from the left (`WAITING_NOTICE_LEFT`), stands where the pill's foot would be, and above the pill while one shows (`--dp-loops-room`). Below 1,340px the command bar reaches the notice's column, and the notice keeps one gap above the bar's band, however many lines the bar grows to (`--dp-bottom-band`). The pill and the notice take layer 10, under the work windows, and are inert while a window reaches left over their column (`coversCorner`, `CORNER_COLUMN_RIGHT`, 330): no hidden button keeps the keyboard.
- The toasts stand bottom right, 336 wide like the lane (`TOAST_WIDTH`), on the lane's edge and foot (`TOAST_RIGHT` 70, `TOAST_BOTTOM` 72, `AppToaster`): clear of the activity rail and one inset above the command band. They keep off the surfaces that register with `useKeepToastsOff`: the review and git windows, whole, and a Fleet's mission panel while it is in view. The Settings page registers too; spanning the work area, it leaves them only the bottom band. Where the front toast would meet one, they take the first place that meets none (`clearOfWindows`, `src/shell/toastLift.ts`): the lane's foot; left of what they meet, at their height, while they keep the tool rail's room; above it, while one toast fits under the title bar; else down in the bottom band, 8 from the bottom (`TOAST_IN_BAND`), on the same edge, over the command bar's end for their few seconds rather than on a window's fields. They also keep clear of an open rail popover (notifications, usage, Settings): above it where one toast fits between it and the title bar, else left of it.
- Overlays keep `OVERLAY_TOP` (46: the title bar and an 8px gap), not the lane's top, so a menu may rise over the tabs row. Their collision padding is the 46 above and 8 on the other sides (`OVERLAY_COLLISION_PADDING`, `src/shell/overlayBounds.ts`; see Surfaces and layers).

## Settings

Every setting lives on the Settings page; the gear's menu (`src/shell/SettingsMenu.tsx`) holds only shortcuts to the ones changed most.

- The gear's menu: the theme (its three palettes, the group labelled), four switches in one unlabelled group (Auto-arrange, Go to agents that ask, Windows notifications, Model router), then "All settings…". Eight rows of the menu's own anatomy, no submenu, no dialog. A switch turns in place and the menu stays open; "All settings…" closes it and gives the keyboard to the page.
- The page is opened by "All settings…", the palette's Open settings (Ctrl+,) and its deep links, or any code with `openSettings(section?)` (`src/settings/settingsStore.ts`). With no section it shows the one shown last, else the first.
- Seven sections: General (the alerts, the canvas's layout, the updates with the app's version beside "Check now", and help: each a group, where each was a section of two to four rows), Themes (the three palettes, in two columns, and under Glass its Background: a preview of a pane over it, the built-in grounds and the user's picture as a choice of swatches, Choose image… and Remove picture, then Dim and, for a picture, Blur as sliders saved when let go), Agents, Agent presets, Fleets, Skills and Menus. They are registered in one place, `SETTINGS_SECTIONS` (`src/settings/sections.tsx`): an id, a name (`settingsMessages.sections`), a lucide icon, an optional description, a component, and who lays it out. The page draws every section's head, never the section (`SectionHeader`, `src/settings/parts.tsx`): its name (`SectionTitle`, at the dialog title's step, `text-base`) and, when the registry gives one, a line on what it holds, at one place and one padding, a hairline under it; it stays while the content scrolls. A "form" section returns groups and the page sets them under the head in columns (below) that scroll. A "full" section (Agent presets, Fleets, Skills, Menus) takes the whole right side under the head, no padding and no scroll of the page's: it lays out and scrolls its own parts. The project's Settings tab has no bar of its own over the sections (the tab says "Settings"); the floating page keeps one, for its Close.
- One list row for every list down a side of the page (`ListRow`, `src/settings/parts.tsx`): the section list, the fleet types, the menus. The agent presets' list keeps the same ink (the selection's tint, the hover, the ring) but its own row, since a preset's row must say what it is for: the name whole (it wraps, never cut), its purpose on two lines at most, then its facts and marks wrapping between facts (2026-12-17), in a list of 224px, 288px where the section is wide. A name alone is the menu's row (32px, the UI step, the second ink, a 16px icon and an 8px gap when it has one); with a summary under it the name takes the first ink and the summary `text-xs` in the third. The chosen one wears the selection's tint (`bg-dp-accent-soft`, `dp-on-soft`) in every one. A list beside an editor is 176px, 256px where the section is wide (`SIDE_LIST`).
- The section list: the arrows, Home and End move through it and show each section as they reach it (Radix Tabs, vertical, automatic activation); the fill snaps, as every row the arrows or the pointer sweep. The page opens with the keyboard on the chosen row; Escape, unless a menu, a dialog or a field used it, closes the page and gives the keyboard back to what opened it (the gear when that is gone).
- A form's parts (`src/settings/parts.tsx`): a group (`SettingsGroup`) is a heading over a card. The heading is the group's strongest line (`GROUP_HEADING`: the UI step, 600, `--dp-text`), a step over its rows' names and two over their hints; it is not `.dp-label`, which stays the quiet label of a panel's part. The card is `rounded-lg` with a hairline edge, its rows parted by hairlines, so a rule leads from a row's name to its control. What a card holds that is no row (a line over a choice, a table) stands in a `GroupBlock`. The groups of a form stand in columns of 24rem at least, as many as the pane holds (`GROUP_COLUMNS`: one at 960px, two at 1,440px, three at 1,920px), each group whole in its column: the pane's width goes to the groups, not to a blank half beside one long column. An on/off setting is a `ToggleRow`, the edit panel's row: its name at the UI step in `--dp-text`, what it does under it in `text-xs` `--dp-text-2`, whole and wrapping with no lone word on its last line (`SETTING_HINT`, `text-pretty`), and the quiet box at the right (`QUIET_BOX`, `ExtensionList.tsx`), the whole row its label, its fill snapping under the pointer. A choice among a few values is a `Select` at `sm` in a `SettingRow`; an action is the `outline` button at `sm`, several side by side in a `ButtonRow`. A setting reads with the gear's words where it is in both (`shellMessages.settings`). "Models by level" (Agents, under the Model router switch) is no table: one agent's ladder at a time (a small choice of the installed ones), a row per level saying what work that level is, and at its right one list, grouped by installed agent: Claude's four models, a CLI's own models where it reads them (its own default first), and a CLI that lists none (Gemini) by its name, with a field under the list for its model (empty: its own default). A level sent to another agent than the ladder's shows it in the list ("Codex · gpt-5.6-sol"). Claude's ladder is set like the others (its default stores nothing), and a choice no longer available, an agent not installed or a model the CLI no longer lists, stays in the list, marked, while the router falls back. The CLI the Fleet runs on is a list too, first in Fleets (`FleetAgentRow`): a CLI that cannot carry one stays listed, greyed by its ink, saying why in a few words. A field that refuses what was typed (a model of Models by level) keeps it, outlined in `--dp-danger` with the error's octagon in its end (`OctagonAlert`: an "X" there reads as a clear button), never the colour alone, and a line in `--dp-danger` under it says which was not kept, an alert a screen reader speaks, as the Notes page's bad name does.
- Settings holds what is the app's, never what acts on one canvas: the scene's files (export, import, PNG) stand with the canvas, in a canvas tab's ⋯ menu (that tab shown first when it is not, its own scene used once drawn) and in the palette's Scene commands (the last canvas shown brought back from any tab, `canvasOnScreen`).
- A section that holds more than one thing has tabs first under the head (`SectionTabs`, `src/settings/parts.tsx`): Fleets shows "Fleet types" and "Templates". Each tab says its count. What is the section's own and always in reach stands at the right of the tabs, in one line (`InlinePick`): the CLI the Fleet runs on. A Templates tab is a gallery (`CARD_GRID`, `GALLERY_CARD`): a card per template with its name, its line, what it sets up, "In this repo" when the repo holds one of that name, and Add; there is no "New from template" drop-down on the page, and no tab while there is no template.
- Agent presets has no tabs (2026-12-17, the user: "still not very usable"). Under the head, a bar holds the repo's two defaults, each named by what it does ("New terminals start from", "Sub-agents given no kit get"). The list holds agents' proposals first, under "Proposals", then the presets, grouped under their CLI's name when the repo mixes CLIs. The chosen preset is one page, never tabs: its head (the name as a title field, what it is for, the CLI it runs on, Start an agent, Duplicate, Delete), its kit (each kind a block showing only what is on, as code-font chips, what is missing as rows with why, an Edit opening the whole list in place, on items first in a frozen order), its launch fields in one row, its instructions. "New preset…" opens one dialog: the blank preset and every template in a list on its left, what the chosen one sets up on its right (`NewPresetDialog`).
- An empty pane says what is missing and what to do (`EmptyPane`): a mark in a hairline tile, a title in `text-sm` medium, one line in the reading size, and its actions ("New blank preset" and "Browse templates", both opening the New preset dialog; "Go to projects" with no project open). The one-line `EmptyState` stays for a list being read and for nothing picked.
- A section's error stays in it: each sits in its own error boundary and `Suspense`, the list and the other sections usable.

## Words

One word per state of an agent, on every surface: the status pill and the foot, the Agents rows and filters, the group labels and counts, the mission rows and the alerts. The table is `stateWords` (`src/agents/messages.ts`), and `src/i18n/wording.test.ts` holds each surface to it. A Fleet is one state, not two: while its mission is open its header pill and its row in the Agents panel read the mission's word (In progress, Finished, Stopped, Not launched, Not landed, Morning report, `FleetStatusPill`), unless the Fleet itself is at work or waits (its own turn, a decision its panel asks), and Ready stays the resting word of a Fleet with no mission; a Fleet that cannot start says the header's word in its foot and no longer asks for a task.

- Working: it is at work.
- Waiting: it asks for the person.
- Ready: its turn is over and it waits for the next message. The Agents panel's resting filter is Ready.
- Blocked, Failed: what its last report says.
- Exited: its process ended (`Exited · 2` carries the code).
- A card of a board says where the agent on it stands (`AgentChip`, `src/nodes/kanban/AgentChip.tsx`), read live from the agent (`src/kanban/carrierState.ts`) and never stored on the card: the agent's own dot (`StatusDot`), its name, and the state in a word, the table's in lower case ("Robin · ready") or what the table has no word for ("limit until 8:50pm", whole in its hint; "asleep", "tasks running"). Only work under way takes the tint (`--dp-accent-soft`), and says its word to a screen reader alone; Waiting takes the wait tint, as everywhere; every other state is `--dp-text-2` on `--dp-surface`, since nobody is at work there. The name gives way to a narrow column, the state never does. Blocked and Failed stay the report's, with the robot mark and their tint, until the agent works again; "closed" is an agent closed with no report, and stays on the card once its terminal is forgotten. A card in Done says its agent's name alone. A name no agent is known by claims nothing: the same quiet chip, its hint "<name>'s card". A card in progress that no agent carries names who put it there on a hairline chip with no ground, and after 30 minutes adds "no news for 47 min".
- Running is no word of the table. A plain console busy with a command reads Working (the filled dot), a quiet one Ready; a sub-agent's card says Working until it is Done.
- Done: only for an agent that reported done. An agent that merely rests is Ready, never Done.
- Inside a line the word is lowercase (`inLine`): "2 working", "1 waiting", "ready".
- The Agents panel counts Stopped apart from Ready: three stopped terminals read "Stopped 3", never "Ready 3", and the Stopped chip is there only while an agent is stopped. A project card on Home says what its live agents do in the same words, worst first ("1 waiting · 2 working"), from the activity the app has for their node ids; it never says "running".
- Some words name an event or a category, not a state, and stay: Stopped (no process runs), Agent exited (Claude left and the terminal is back at its shell), and Finished, the notifications' category and a mission's state, and Queued, the mission's tasks no agent has taken yet (Waiting stays what an agent asks of the person, so a goal-less Fleet reads "Ready for a goal").
- The marks: a filled dot is Working, the ringed dot Waiting, the hollow ring Ready, a hollow square Exited or Stopped (the stop mark, in text-3), a solid square a failure. Shape tells them apart before colour does.
- A night whose report shows (it ended, or its time ran out) is "Morning report" in the status line, the Fleet's pill and its row, never "In progress · 0 min left". The report leads with the night's figures in one line (mono figures: `1 done · 1 blocked · 1 not finished`), then the one next step (stop what still runs, land, or clean up), then its sections. An agent the Manager took off its task (`requeue_task`, `drop_task`) is not running: a requeued task is listed in the queue, a dropped one once as "Dropped by the Manager".
- A decision a panel asks of the person (a Fleet's plan go-ahead, Land, Clean up, a typed mission's gate) is a wait, as an agent's question is. It counts as Waiting, shows in the rail's badge and notifies; the waiting notice lists it only while its panel is out of view.
- A team member that reported blocked asks the person too: its question stands in the Fleet's foot (title, its words, Show), its first line under its row, and the member counts as Waiting, once, in the lane, the rail's badge, the waiting notice and Notifications ("Aquaman · Blocked", a fixed body). Its own pill keeps saying what its report says, Blocked. The wait ends when the person answers it (new work clears the report), the task is handed on or dropped, or the mission ends. The agent itself still rests on its report: the mission's clock and stalls read that.

Sentences:

- A one-sentence text of the interface ends without a period: a label, a hint, a line in a dialog or a toast. "Could not save the canvas", not "Could not save the canvas." `src/i18n/wording.test.ts` scans the `messages*.ts` files, `src/mcp/` apart, for one that keeps it. A trailing ellipsis stays.
- A hint says what the person gets or risks in twelve words or fewer (D-1d): a key named `hint` or `…Hint`, or a string of a `hints:` object. The how, the mechanism and the tool's name go behind a "Why?" or in the hint's tooltip, never in the line. `src/i18n/wording.test.ts` holds it as a ratchet: a file not listed has none longer, and the list only shrinks.
- Text of several sentences keeps the periods between its sentences, and the test leaves it alone: it does not ask for a last one. Text an agent reads keeps its periods whole (the MCP server's, in `src/mcp/`, the Notes tool's lines, a loop's prompts), and so do the clauses of a paragraph the app joins (the clean-up's report, a link's reason). The test lists each such exception by a fragment of its text.

## Marks

What each small mark means is fixed, so the round dot stays the one signature of an agent.

- The round 8px dot is an agent's status alone: `StatusDot` (`src/nodes/terminal/StatusDot.tsx`) draws it. A palette's swatch and a chart's points and keys are the only other round dots (`statusDotOnly.test.ts`).
- A group or a role is a bar of its colour, 2px by 14px (`RoleMark`, `src/components/marks.tsx`). Beside its name it is hidden from screen readers; alone, as in a terminal's header, it takes a `label`.
- A step is a segment of its frieze (`STEP_LOOK`): done thin, under way thicker, to come dashed, failed ending on a stop. It reads by its shape as much as its colour.
- Unread is a row's weight and ink (medium, `--dp-text`, with a screen-reader word), not a dot. Unsaved is its word ("Unsaved changes"), and a pencil in a file's tab.
- A default is its word in a hairline tag beside the name: an agent preset's "Default" and "Sub-agents" (`Marks`, `src/agentPresets/Marks.tsx`), `rounded-sm`, `border-dp-line`, `text-xs` in `--dp-text-2`. Never a dot, never a colour alone.
- Missing is its word: a name an agent preset holds that the folder lacks reads "missing" where its source would be, in `--dp-wait` and the code font, and says why on its second line (on the preset's page, a row under its kind's chips: the triangle, the name in the code font, why); a count of them ("2 missing") takes the warning's triangle in `--dp-wait` beside the words, which stay in the text's ink. A missing plugin offers "Install", which opens Claude's own `claude plugin install` in a terminal on the canvas, in plain sight (`src/agentPresets/installPlugin.ts`); the app installs nothing else, and a carried server's missing command only says what to install.
- Role hues stay at least 25° of OKLCH hue from every palette's wait colour, so a frame beside a waiting agent never reads as waiting. A grey has no hue to mistake (`sceneColors.test.ts`).

## Icons

One meaning, one glyph. A ring's chip, a ⋯ menu's row and the palette's line take their glyph from one map, `ICONS` in `src/commands/icons.ts`, so the glyph learnt on the ring is the one seen in a menu. `icons.test.ts` holds the rules: no two meanings share a glyph unless the map declares them aliases (`ALIASES`), and every glyph of a ring, an arc and a layout is a value of the map. An agent's mark is not here: it is the agent's own (`AgentMark`).

| Meaning | Glyph | Meaning | Glyph |
|---|---|---|---|
| Copy · Paste · Duplicate | `Copy` · `ClipboardPaste` · `CopyPlus` | Close (a terminal, a group, a Fleet), in danger ink | `X` |
| Rename · Quick note · Write an instruction | `Pencil` · `StickyNote` · `MessageSquare` | Delete (a drawing only) | `Trash2` |
| Review changes · Zoom to group | `FileDiff` · `Focus` | Stop · Pause · Resume · Restart | `Square` · `Pause` · `Play` · `RotateCw` |
| Arrange | `LayoutGrid` | Bring to front · Send to back | `BringToFront` · `SendToBack` |
| Group · Ungroup · Fold · Unfold · Leave the group | `Group` · `Ungroup` · `FoldVertical` · `UnfoldVertical` · `LogOut` | Lock · Unlock | `Lock` · `LockOpen` |
| New terminal (console) · In folder | `Terminal` · `FolderOpen` | Add an agent · Other agent | `UserPlus` · `Plus` |
| Fleet, and Link a Fleet (an alias) | `Network` | Link (a Fleet to an agent) · Kanban | `Link` · `Kanban` |
| More · Options · No agent found · Opens a level (on a ring chip) | `Ellipsis` · `SlidersHorizontal` · `SearchX` · `ChevronRight` | Layouts: Grid · One row · One column | `Grid2x2` · `StretchVertical` · `StretchHorizontal` |
| Layouts: 2, 3, 4 columns · Tree | `Columns2` · `Columns3` · `Columns4` · `ListTree` | Overview | `Scan` |

- Close is a cross and Delete is a bin: a node is closed, never deleted, so a Fleet's ring says Close with the cross; the bin stays for a drawing.
- The Fleet's glyph is the Fleet's alone: the Tree layout is a tree (`ListTree`), the Grid layout a grid (`Grid2x2`), and Arrange keeps `LayoutGrid`.
- Play is Resume. The canvas ring's launch chips show the agent's own mark, never a Play.

## One name per action

An action has one full name on every list surface (the ⋯ menus, the palette, the Edit panel, a ring's hub), and its ring word shares that name's verb or noun (`rings.test.ts`, "one name per action"): *Leave the group* · *Leave group*, *Link a Fleet* · *Link Fleet*, *Close the fleet* · *Close*, *Quick note* · *Note*, *Review changes* · *Review*. Where a panel or a menu shows the action it draws it from the registry, so its name and glyph cannot drift: a ⋯ row is a `CommandItem`, the Edit panel's Duplicate and Close beside its Name are `CommandIconButton`s (`src/menus`). The palette's section ("Terminal · Batman") says what the old long names ("Quick note on this terminal") used to repeat.

A ⋯ menu's rows are the commands themselves (`CommandItem`, `src/menus/CommandItem.tsx`): the registry's glyph, its full name, its registered key at the right in the mono figure and `--dp-text-3` (a command with no key shows none), danger ink for a command that ends something, and a row that cannot run now greyed by its ink with its reason in the app's hint. The terminal's ⋯ is the first; the group menu and the Fleet's follow.

## Menus

Ten menus can be arranged by the person (Settings > Menus): the five rings (canvas, terminal, group, Fleet, selection) and five lists (the terminal's ⋯, the Fleet's ⋯, the group menu, the ＋ menu, the gear). Each has a default in code (`src/menus/menus.ts`: a ring's from `RINGS`, a list's by sections) and a layout the person saved, kept by key, never by position (`src/menus/menuLayout.ts`, the setting `menus.layout`, global). A default that changes later is merged, not overwritten: a new default entry goes after its nearest default predecessor still present, in the same tier, and a ring that is full sends it to More.

- **Pin** means one thing per surface. A ring: on its first level (up to 7 and More, or 8 with More empty); unpinned is in More. A list: in the "Pinned" block at the top, above a separator. The gear: a switch shown in the gear menu.
- **Hide** takes an entry out of the menu, and More, and nothing else: every hidden or unpinned entry stays in the function palette.
- **Locked** entries can be moved but never hidden, each with a reason of twelve words or fewer, written where the person sees it: *Stop the process* (terminal ⋯), *Close the group* (group menu), *Install another agent…* (＋ menu), *All settings…* (gear).
- A row that depends on the moment (Leave the group outside a group) keeps its place and is greyed with its reason; one a CLI cannot do is not drawn.

- **The Menus section** lists the ten under "Rings" and "Lists", each named for what it is ("Canvas ring", "Terminal ⋯ menu"), never a bare "Canvas" or "Fleet" beside the page's own sections. An editor's groups are the form's (the same heading over the same card), in the form's measure (`max-w-2xl`); a list menu's card holds what the menu holds under one heading, a hairline where the menu draws one between its sections. "Reset this menu" and "Reset all menus…" are greyed while nothing is changed; the second is quiet, and asks before it acts.
- **A ring's editor** (Settings > Menus, the five rings listed first): a static preview drawn by the live ring's own dial and wedges at its own size, 300 px across (scaled, its 12 px labels fell under the floor: DS-07), redrawn at once on every change, beside the rows and in view while they scroll where the editor is wide (over them when it is narrow), then three groups: "On the ring (n of 8)" (More takes one place when it holds anything), "In More" and "Hidden" (the pool's entries too, so adding one is Show). A row says its name, its ring word, and, for a chip whose command is the one of the moment (the default agent, Pause or Resume, Group or Ungroup), the rule it follows. A step past 7 and More is refused in words: "The ring holds 7 and More. Move one to More first." A step that sends a chip to More by itself (Show on a full ring) says which, in a line under the preview ("Kanban moved to More"), with Undo.

### The ring: a dial of wedges

A ring is Open Tangerine's wheel (its `RadialView.swift`, 2026-12-11): up to 8 rounded wedges round a hub, each its own button (`src/radial/gesture.ts`, `src/radial/wedge.ts`). The wedges fill the band from `INNER_RADIUS` 64 to `DIAL_RADIUS` 150, a 4 px gap between each and round the hub, their four corners rounded 14 px (less on a wedge too narrow for it). The hub, 60, fills the hole. There is no disc behind: what lies behind shows through the gaps, and blurred through the wedges and the hub (glass, see Token roles). The dial casts the float shadow's drop and blur in calm (`--dp-dial-shadow`), drawn by a layer under the wedges (`DialShadow`) outside their outlines only, so it never darkens the glass; none in the dark palettes. A ring of fewer wedges spreads them evenly round the dial. The pointer points by angle and distance, never by the element under it: each wedge owns its share of the circle from the hub to `HIT_RADIUS` (166), gaps included, and past it a click closes the ring. The ring stands at least `REACH` (158) from the window's edges, 8 px more.

A wedge covers the dial's box and clips itself to its outline; an SVG draws its edge along the same path, 1 px of a 2 px stroke left inside. Its glyph (16 px) sits over one line of its short name (12 px, 600), the two centred on a circle of 108 (`LABEL_RADIUS`), the name as wide as its wedge's chord there less 6 px and never wider than the band less 8 (76 on a ring of 8, 78 on a smaller one). A name that outgrows it ends in an ellipsis, the hub telling it whole. A wedge that opens a level carries a 12 px chevron (`opensLevel`) by its glyph; More's own "⋯" is its mark. An empty place of a paged level keeps a dashed outline, so the ring stays whole. States, by token:

| State | Fill | Edge | Ink | Motion |
|---|---|---|---|---|
| Rest | glass: `--dp-dial-wedge` over the blur | `--dp-dial-edge` | label `--dp-text`, glyph `--dp-text-2` (`--dp-danger` for a danger wedge) | |
| Pointed, runs | `--dp-accent`, opaque | none | `--dp-on-accent` | 4 px out, 2.5% larger from the hub |
| Pointed, danger | `--dp-danger` | none | `--dp-on-accent` | 4 px out, 2.5% larger from the hub |
| Pressed | as pointed | | | 0.97 from the hub |
| Greyed | glass: `--dp-dial-wedge-off` over the blur | `--dp-dial-edge` | `--dp-text-3`, never opacity | |
| Greyed, pointed | `--dp-accent-soft` over `--dp-dial-wedge-off` | `--dp-line-strong` | `--dp-text-2` | |
| Marked (saved layout, default agent) | rest | 2 px `--dp-accent` | a 12 px Check by the glyph | |

The hub is `--dp-dial-hub`, glass a step under the wedges, with no edge: a × at rest, "‹ <level>" in a level, the full name (13 px, 600) and its reason or note under a wedge pointed at. Its second line is `--dp-text-2`. `legibility.test.ts` holds every ink on the dial's tints at 4.5:1 over the canvas, a surface, a card, a terminal and its head (a level's chevron, an icon, at 3:1), and the names' ink at 4.5:1 over black, white and a block of the ink too.

- **A choice among items is a level of the dial**, never a list and never an outer arc: its entries take the ring's places, the hub reads "‹ <level>" and goes back (with a wedge pointed, its full name and its reason, else its note, else the level's name). A choice that needs typing (a custom command, a model) keeps its popover or dialog.
- **One entry is no choice**: a wedge whose level would hold exactly one entry runs it (or is greyed with that entry's reason), so its chevron is absent.
- **A level of more than 8 entries pages**: the ring's 8 places on every page, the entries in the first seven and "More (n)" in the last (n the entries on the page it leads to, the pages cycling). A short last page leaves its other places empty: they point at nothing, a click there does nothing, the arrows skip them.

## Alerts

Toasts, the waiting notice, the error screens and the Windows notifications are one family: one surface, a tone per type, the app's buttons, one voice. Their copy lives in each area's `messages.ts`: plain, short English, no exclamation marks.

Toasts (Sonner: `src/components/ui/sonner.tsx`, placed by `AppToaster`) are read in a glance, over work that goes on. One anatomy for every one of them, drawn on Sonner's own parts by one grid (`index.css`):

```
[mark]  The thing, or what happened                    [×]
        Who did what, or what to do next     Show   Undo
```

- **The mark** (16px, on the first line) says the kind before a word is read. What an agent did wears the agent's own mark, its CLI's as in the Agents panel, a Fleet's or the Decider's (`AgentNewsMark`, `src/notifications/NewsMark.tsx`). What the app says wears its tone (`TOAST_TONES`): a check in `--dp-ok`, an "i" in `--dp-accent-ink`, a triangle in `--dp-wait`, an octagon in `--dp-danger`, a spinner in `--dp-text-2`. A question wears the question mark in `--dp-wait`. Never the colour alone, never a tinted fill, no `richColors`. Every toast has a mark: a bare `toast(…)` with no `icon` is refused (`src/i18n/toasts.test.ts`).
- **The first line** is the subject, at the UI step (13px), medium, `--dp-text`, the only words in the ink. An agent's change names the thing it changed, alone, with no quotes and no sentence around it; it stands on one line and is cut with an ellipsis (`CutLine`), the whole in a hint beside the toasts and in the bell's panel. Any other title is at most 8 words and may take two lines.
- **The quiet line** (`--dp-text-2`) says who and what (`Thor · moved to Done`: a second line, meta, 12px), or what to do next, what was asked or reported (reading text, 13px; see Typography, Roles). Twelve words at most, and only what the person needs: no advice meant for an agent, nothing the title or the button says already.
- **The words to press** stand at the end of the quiet line (`TOAST_CLASSES`): ghost text in `--dp-text-2`, 24px high for the pointer, the ink under it. Never a box: an `outline` button outweighed the message it stood beside. Undo is always the last, and Show before it.

Three kinds, and how long each stays:

| kind | edge (dark palettes) | stays | closes |
|---|---|---|---|
| News: an agent did something, what you did is done, a fact | half of `--dp-line-strong`, 1.5:1 | `TOAST_MS`, 6 s | by itself |
| Failure: `toastError`; an agent that ended Blocked or Failed | `--dp-line-strong` for an error | until closed, or the same failure replaces it; an agent's, until the person comes to it | the × |
| Question: `showDecisionToast`, the resume offer, `showWaitToast` | `--dp-wait`, as a terminal that waits | until answered, or no longer asked | its answer; the × of one with nothing to answer in the toast |

- Nothing that needs the person leaves by itself. An agent held on a dialog (`src/mission/stalls.ts`), the usage limit and a preset an agent proposes go through `showWaitToast` (`src/mission/missionToasts.ts`): each stays while what it says holds, and says since when ("Loki · Waiting since 14:32"), not for how long.
- The toasts stand open, one above another, `MAX_TOASTS` (4) at most, and as many more as it takes to show the oldest that stays (`visibleToasts`): news never hides a question. When what stays outgrows the window, the oldest failure leaves (`beyondRoom`; the log and the bell keep it), never a question. Lifted over a rail popover or a Fleet's panel, they pile up once they no longer fit above it, and open under the pointer.
- They wait while the pointer is on them, and while the keyboard is (`useHeldByKeyboard`: Sonner pauses for the pointer alone).
- **An agent's changes are counted, not repeated** (`src/agents/agentChanges.ts`). While an agent's toast stands, its next changes join it: "Thor · 4 changes" over what they are, the newest first, with See all (the bell's panel, on the changes, each with its own Undo) and Undo all, which takes them back from the newest. Undo all is offered for `MAX_UNDO_ALL` (10) changes at most, each with an Undo. Once more than `MAX_TELLERS` (2) agents tell at a time, one toast counts for them all. An agent's finish has one toast too, its latest.
- What an agent changed is a `ChangeLine` (`src/agents/changeLine.ts`): the thing, who, and what was done, a few words that follow the name. The toast and the bell's row draw the same two lines from it.
- Surface: the opaque `--dp-surface`, `rounded-lg`, `--dp-shadow`, 9px by 12px inside: 40px high for one line, 58 for a change, 62 for a title and a sentence. One toaster, bottom right, as wide as the lane, on its edge and foot (`AppToaster`, `TOAST_RIGHT`, `TOAST_BOTTOM`; see Layer zones): it keeps off the review and git windows and a Fleet's mission panel, and clear of a rail popover. Inter, like the rest of the app.
- A question is drawn by `QuestionCard` (`src/shell/DecisionToast.tsx`), the resume offer included: the same grid, then `AccentButton` first and a quiet dismiss, both at `sm`. A word at the end of a line is a side action, not the answer to a question. One question, one line of what the answer does: the panel that asks it says the rest. A question a panel asks too shows in a toast only while that panel is out of sight (`askInToast`, `src/mission/missionToasts.ts`): its home asks it always, and the toast goes when the panel comes into view or the question no longer stands. A Fleet's foot counts where it is drawn: lifted over its body above the command bar (at 960x600), it is in sight, and no toast asks the same; an empty one, between missions, where its lift will put it. A typed mission's gate (open the next phase, `GatePrompt`) has no toast at all: the Manager's `need_user` already reaches the Fleet, which points the user to the panel, so a toast would ask it a third time; its wait shows in the waiting notice, while the panel is out of view, and a notification.
- A screen reader hears each toast once: the toaster is one polite region, and an error's words are a `role="alert"` inside it (`ErrorMark`), so a failure is said at once and not twice.
- Motion: `--dp-dur` on `--dp-ease-out`, with no `box-shadow` in the transition list. Under reduced motion, toasts only fade.
- Sonner injects its own style unlayered, later than `index.css`, so it beats every utility. `index.css` rolls each property it sets on the title, the description, the buttons and the close back to the utilities' layer (`revert-layer`), with a selector that out-ranks its strongest rule. Opacity stays Sonner's, since it hides the toasts piled behind. It also puts the app's font back. `src/theme/alerts.test.ts` checks all this against Sonner's stylesheet.
- A custom toast (`toast.custom`) is not Sonner's styled one, so it carries its own mark (`data-decision-toast`, `data-resume-toast`) for its edge (`index.css`); `legibility.test.ts` checks both. Use one for a question only.
- Sonner merges a toast into the one whose `id` it takes: give `description`, `action` and `cancel` even when there is none, or the last one's stay.
- A toast is not kept. The notification panel (the bell of the right rail, `src/notifications/`) keeps four kinds of news, each recorded where it happens with `recordNotification`, its node named so its entry is filed under that node's workspace: an agent that finished (`src/shell/finishAlert.ts`), a question an agent asks (`src/shell/waitingAlert.ts`), a board whose cards are all done (`src/shell/boardDoneAlert.ts`) and a change an agent made on a board or the canvas (`agentChanged`, `src/agents/agentChanges.ts`, called by the tool that made it), an entry kept read for the session only, with the toast's Undo. A row draws the toast's mark and its two lines. The panel lists the news by project, the open one first, each under its name (no heading when every row is the open project's); an agent and a board have one row each, their latest word (`latestPerSubject`, `src/notifications/store.ts`); the changes are listed under their own filter only; and what the person has seen is read without a click (`src/notifications/seen.ts`).

Errors:

- Every error toast goes through `toastError` (`src/lib/errorToast.tsx`). `toast.error` appears nowhere else.
- The title says what failed, in the app's words ("Could not save the canvas"). It is never the error itself: no `String(error)`, no `error.message`, no "AppError:", nothing in Rust's or the OS's wording.
- Under it, when the app knows, comes what to do next (`next`): one sentence of at most 12 words in `--dp-text-2`. Promise no fix the app cannot know.
- The error's own text is its detail (`errorDetail`): the first line only, without the class name, the `(os error N)` or a stack, at most 160 characters, in the code font in `--dp-text-3`. It shows at once when there is no `next`, else behind "Details", which opens it in place. The whole error goes to the log, once.
- An error stays until it is closed. The same failure again takes the place of the last one (its title is its id).
- `src/lib/errorToast.test.tsx` rejects a toast whose title is a raw error, and any `toast.error` outside the helper.
- Inside a panel the same parts stand in `InlineProblem` (`src/components/InlineProblem.tsx`), never a raw error. The title says what failed in the app's words. Then the next step, naming only what the app or a terminal can do (no git command as if the app had it). At most one action, the `outline` button at `sm`, or two when the app can run the fix: that one first, in the accent (`primary`), the way on beside it outlined (a refused push's "Pull and push again", a terminal in plain sight, and the window's Push steps back to the outline meanwhile). A failure screen (the start, a broken part, a broken interface) leads the same way: what failed, what to do, the actions, and the error's own words last, below them. The error's own first line comes last as a detail, in the code font in `--dp-text-3` (`errorDetail`), and the whole error goes to the log. It sits where the problem is, a `place`: a band under a panel's tabs, the middle of a pane that has nothing else to show, a line among a list's rows, or bare in a row of its own. Its tone is the toasts': an octagon in `--dp-danger` for an error, a triangle in `--dp-wait` for a warning, never the colour alone. `src/i18n/alerts.test.ts` holds the panels' lines to the toasts' voice.

Screens and notices:

- The start-up error (`StatusScreen`), a project whose workspaces do not load (`ProjectView`) and a render error (`CrashNotice`, `AppCrash`) all read the same. The title comes in the app's words, then the error's detail in the code font, `text-xs`, `--dp-text-2`. The full screens and the crash notices end with the ways out: try again, the logs, troubleshooting. The project's load error has none of its own; the title bar and the project picker stay usable.
- The waiting notice (`WaitingNotice`) uses the same raised surface, bottom left, with one row per agent. Each row shows the agent's waiting `StatusDot`, the ringed signature dot, never a plain colour dot. It stands in the corner's stack, under the work windows, and is inert while one covers it (see Layer zones). A row reads as a toast does: the agent on its first line, medium, then the question's first two lines at 13px, quieter: the question's text may show here, in the window. The corner yields to a panel in view: a Fleet's decision is not listed while its foot is in sight (`useFleetsInSight`, `src/mission/missionToasts.ts`), and a mission's "joined" toast is not shown while that Fleet's is (`joinInSight`).

Questions:

- Code Studio asks about an open file in one decision bar under the tabs (`DecisionBar`, `src/studio/parts.tsx`), over the editor's top edge so the code never moves down for it. The question first, then the quiet dismiss, the destructive answer and the accent one, all at `sm`. Only one question at a time: the bar for a tab's unsaved changes covers the file's own question (changed or deleted on disk). The window's close keeps its dialog (`UnsavedDialog`), in the same words and the same order.

Windows notifications (`waitingAlert`, `finishAlert`):

- The title is the agent and its state, in the state table's words (see Words): `<name> · Waiting`, or `<name> · Done`, `· Blocked`, `· Failed` for a report, `· Ready` for a turn that ended without one. The finish toast in the window reads the same, under the bell's mark for that state. The body is one line.
- A waiting agent's body is fixed, "Has a question for you", the second time it is told too (`alertStuck`, after 10 min). Never the question: a notification can show on the lock screen. A Fleet's decision says its own fixed line too ("Has a plan for your go-ahead", "Asks to land its mission"), never the mission's name, branch or folder. What stays in the window may quote the question: the waiting notice does. The notification panel and the corner widget stay in the window: they keep the question itself under the title (`recordQuestion`), as the waiting notice shows it, one grammar for every row (`<name> · <state word>`, one line, the place), a question marked with a question mark and a Ready agent with the resting ring (a check is for a reported Done). A finish's body is its summary line, and none when the turn ended with nothing to say: Windows then shows "Ready for your next message", the panel nothing under "Ready".
- Never "dummyPlane" in the title: Windows shows the app's name and icon above it. That holds for the installed app, whose Start menu shortcut carries the identifier (`dev.dummyplane.app`). A build run from `target/debug` or `target/release` shows as Windows PowerShell, because the notification plugin leaves the identifier off there.

Native dialogs:

- Only the folder pickers (`@tauri-apps/plugin-dialog` `open`, `directory: true`). Everything else is the app's own dialog or toast, with no `window.alert`, `confirm` or `prompt`.
- One exception: a database that does not open at start-up (`database_failure`, `src-tauri/src/lib.rs`). It happens before any interface can run, and its text follows the same voice.

## Empty and loading states

What a pane or a list says when it has nothing to show (still reading, nothing there, nothing picked) is `EmptyState` (`src/components/EmptyState.tsx`), the one copy for the git, review, studio and notes panels: `text-xs` in `--dp-text-2`, centred in a pane (`place="pane"`) or a line among a list's rows (`place="list"`). A problem is an `InlineProblem`, never an `EmptyState` (see Alerts). `src/theme/panels.test.ts` keeps the copies out.

- A loading line opts in to a grace (`grace`). It keeps its place, empty, for `GRACE_MS` (150ms), then speaks, so an answer that arrives within it shows no "Reading…" flash. The other states, nothing there and nothing picked, speak at once, and so does a loading line that turns into one: the answer is in (`useGrace`).
- A lazy workspace (Code Studio, Notes) loads behind a `PanelSkeleton` (`src/shell/PanelSkeleton.tsx`) in its `Suspense` fallback, never the bare canvas: its own frame, a list and a page in `dp-glass-strong` with quiet bars (`bg-dp-hover`), where the workspace will stand (under the bars, left of the activity rail or of an occupied lane; see Layer zones). It waits `GRACE_MS` before it draws, so a module already loaded shows nothing. It is named for a screen reader at once (`role="status"`, `aria-busy`) and is still: nothing in it moves.

## Pictures in an output

An agent's output (`show_output`, `src/openui`) may show images from files of the machine, with `Image(alt, src, caption?, width?)` (`src/openui/image.tsx`, drawn by the kit's `Image` override). It is the only picture an output draws: Markdown and Link stay free of images.

- A thumbnail, 160px wide unless the agent gives a width (kept between 48 and 520px), its `--dp-line` hairline on `--dp-surface`, `rounded-md`, the image at its own ratio. The caption sits under it in `text-xs`, `--dp-text-2`, two lines at most. The alt text is required.
- A click opens it larger in the app's dialog (`DialogContent`, widened only: no fill, border or radius of its own), its alt text as the title and its caption as the description. Escape or the dialog's close button closes it and gives the keyboard back to the thumbnail. The thumbnail takes the house focus ring (`FOCUS`, `src/openui/parts.tsx`); no `zoom-in` cursor (`motion.test.ts` bans the word), a pointer.
- A thumbnail in a `Row` keeps its own width (as a Button, a Link, a Badge) and hangs from the top of its line. A size by theme grid is a `Table` whose cells are a `Stack` of an Image over its Badge; there is no Grid component. Twelve at most shown at once (`MANY_IMAGES`; a Card folded with collapsed true and the other Tabs hold the rest, so `show_output`'s warning counts only what shows).
- A file that is missing, refused or does not draw is never a broken `<img>`: a small dashed placeholder at the thumbnail's width, an `ImageOff` mark, the reason in `text-xs` `--dp-text-2` (not found, not a PNG, JPEG, WebP or GIF, not an absolute local path, over 20 MB, could not be read, could not be drawn) and the file's name under it in `--dp-text-3`. While the file is read, the same box holds an `ImageIcon`, still.
- The files are read by one command, `read_output_image` (`src-tauri/src/commands/output_image.rs`), and drawn from `blob:` URLs, so the CSP and the asset protocol stay as they were. It answers for image files only: an absolute path on a local drive (no `\\server\share`, `\\?\` or `\\.\`), the extension png, jpg, jpeg, webp or gif, its first bytes an image's (a `.png` of text is refused), a regular file (no folder; no device or pipe: on Unix the regular-file check, made before the file is opened, refuses them; on Windows a device or a pipe is reached only through a `\\.\` path or a reserved name, which the prefix checks refuse), 20 MB at most. A URL lives while a part shows it (`src/openui/imageCache.ts`: parts of one path share one read, the last to go revokes it) and the file is read again when the output changes, never for each chunk of one streaming.

## Node chrome

A terminal and a fleet share one header, `NodeHeader` in `src/nodes/terminal`, built from the same pieces so the two cannot drift:

- One 36px row (`h-9`) on the terminal's head colour (`bg-dp-terminal-head`), a hairline below.
- The name is 13px (`text-(length:--text-ui)`), medium weight. It gives way first: the end group never shrinks.
- A sub-agent (a terminal opened by `spawn_agent`, a Claude subagent cell) stacks what it was asked under its name (`NodeTitle`): two 16px lines in the row, the task in `text-xs` and `text-dp-text-2`, one line with an ellipsis, the whole line and an excerpt of the task in a tooltip that the keyboard reaches. While the name is renamed, its field takes the row alone.
- At the end, the quiet facts, then the actions as `icon-sm` (28px) buttons, muted until pointed at. Use `RemoteButton` and the other header buttons as they are; do not wrap them to resize them.
- What a node needs only now and then lives in one `⋯` menu (`HeaderMenu`), not on the row.
- Close is the last control.
- A Fleet's mission panel asks each question in its foot, in one shape: the question, its lines, then its answers at the right end, the accent last (Land, the gate's Open, Apply the changes, the leftovers' Clean up). Under them the mission's own row holds one action, at its right (Launch the mission, Stop the mission, Clean up the mission). Nothing to press stands at the foot's left, where the waiting notice covers the canvas. Its status line takes its dot and words from the decision it waits on (`decisionOf`, `src/mission/decisions.ts`), the waiting notice's source. The state word and each question's title read at the UI step, medium, in `--dp-text` (`READING`); the rest of the panel is 12 px, and a plan under review stands, under its "Plan" heading, above the rows that set the team up. A failed go-ahead is an `InlineProblem` in the foot, above Launch. A refused Land is one too, where its question stood, with "Land again", its status line reading "Not landed"; it toasts only while the panel is out of view. An answer that takes its control away (or disables it, Launch) gives the keyboard to the foot's next control, else to the status line (`focusHome`, `src/mission/focusHome.ts`), never to the page.
- A mission's lanes, in the plan and while it runs, take the frame of Settings › Fleets' grid (`src/mission/laneLayout.ts`): a `rounded-lg` hairline box, a hairline between two lanes, no card inside; a lane's name at the UI step, medium, on the left with what is true of it whole, its agents and tasks at 12px on the right. A lane's tasks are a line of step marks (`STEP_LOOK`), never dots: a dot is an agent's. Its counts are the button that opens its lists.
- A Claude-only control (Remote Control: the phone, its menu rows) shows on a Claude session only, a terminal's or a Fleet's.
- The Decider (autonomous mode) is another kind of agent and its chrome says so without colour: its frame's hairline is dotted, in the frame's own colours, as its wires are (`frameStyle`, the one kind a frame shows: never an identity), a still `Scale` mark where a worker's agent mark and CLI switch stand (on its minimized card too), its "Decider" tag beside its name once renamed, its model said but never offered, no group role mark; its foot holds its dot, its state and whom it answers for, and none of a worker's worktree, router or Link.
- The chips and the clock (`WIDE_ONLY`) hide when the node is narrower than 448px. The header is a size container (`@md/head`), so it is the node's width that decides, not the window's.

Press rule: `active:scale-[0.97]` sets the CSS `scale` property, not `transform`. A transition list that names `transform` leaves the press snapping, so name `scale`: `transition-[color,background-color,scale]`, with `duration-(--dp-dur-fast)`, `ease-(--dp-ease-out)` and, under reduced motion, `motion-reduce:transition-[color,background-color] motion-reduce:active:scale-100` (the press stops moving, the colour still eases). `Button` already does this; when a class overrides its transition list, keep `scale` in it. (`transition-transform` is fine for a rotate or a translate: it covers `translate`, `scale` and `rotate`. A bare `transition-[transform]` does not.)

## Wires

A wire is an Excalidraw elbow arrow marked `customData.dummyplane.kind === "wire"` (`src/agents/wires.ts`), 2px, no heads, faint at rest: a tone of its own in each palette (`WIRE_AT_REST`), its accent worked into its canvas, 3:1 on it or more. A tone, not an opacity: lines that run over one another on a trunk must not add up. The lines of the node the user is at (the terminal they type in, else the one node selected) are drawn over the scene in the accent, 3px (`WireActivity`, `wiresOf`); picking a node never writes to the scene. A message passing over a wire runs a light along it (see Motion). What a wire is reads from its stroke and its place, never from its colour alone:

- A team link (Fleet to a group or a terminal), an agent link ("+ Link"), a spawn wire (`spawn_agent`, from the parent to the sub-agent): solid. A Decider's wire to an agent it answers for: dotted.
- A talk wire: dashed, in the same colour. It forms when a message passes between two terminals, a Fleet or a Kanban board that no wire joins yet (`talk` in `src/agents/talkWires.ts`). It is saved with the scene, is no undo step, and never puts an agent on a Fleet's team; linking the two by hand turns it solid.
- A mission's wires: its Fleet to its board, its board to its Manager. Plain solid wires; a Kanban board is a wire's end.

A wire is also a permission: a board's cards, who messages whom and who opened whom are read off the scene. One that says what another line says already is not drawn, and stays (`withWiresHidden`, `src/agents/wires.ts`; `isHiddenWire`): clear and locked, so the pointer, the selection and the eraser never meet it. Never delete one to tidy the canvas, and never skip creating one.

A family's group (an agent and the sub-agents it opened, `src/agents/familyLayout.ts`) has one line per agent:

- The parent stands on the left, what it made (boards, outputs, drawings, its quick note) under it; its sub-agents in one column right of it, `GROUP_GAP` away and `ROW_GAP` apart, theirs in the next column. What a sub-agent with none of its own made stands right of it. The frame fits what it holds, both ways.
- One trunk out of the parent's right side, a branch into the middle of each sub-agent's left side; one line straight down from the parent to what is under it.
- Not drawn at rest (`src/agents/wireRest.ts`): a sub-agent's link to a board, or to the Decider, that one of its spawners in the group has too (its header names its card instead: "Card: …"), and the talk wires between two of the family. A board linked by hand that the parent is not wired to keeps its line.
- A place is the user's only when they dragged a node there (`byHand`), by more than a nudge: a pin alone may be the app's.
- Finished sub-agents fold into one strip at the bottom of the column (`src/canvas/strips.ts`, `src/canvas/overlay/FinishedStrips.tsx`): from two on, each reported done with every sub-agent of its own. The strip is as wide as the column and as tall as a minimized card, a check mark, how many, and their names in `dp-chrome-text`; one line runs to it. A press opens it into their minimized cards, a press on a card opens that terminal. While a node is picked, the names its lines lead to are lit in the accent fill. It folds on its own only when it moves nothing the user is at (`src/agents/foldWatch.ts`), out of the undo history; an agent that waits, fails or is given work comes out at once. What a folded agent made stays in sight, right of the strip.
- Not a mission's group, a Manager's team, a Fleet's family, nor a group whose own Arrange gave it another layout. The group's Arrange as a tree gives a family its layout back.

The Manager's team is a vertical tree, not the left-to-right layout of a family's group nor the flowchart of the spawn trees outside one (`src/agents/treeLayout.ts`): the Manager on top, each agent's sub-agents under it in rows of at most four that wrap (twelve agents read as a 4×3 grid, about a screen's shape), the rows left-aligned on the parent, `GROUP_GAP` (96px) between a parent and its first row and between rows, `COLUMN_GAP` (32px) between siblings. Each wire leaves its parent's bottom middle and enters its child's top middle. A first-row child's wire goes down to the middle of the gap, across, down; a later row's runs down a riser 16px left of the rows and across in the middle of the gap above its row. No wire crosses a node. Every reflow redraws a wire whose route went astray, so a drag or a closed agent leaves the tree tidy again.

## Colour rules

- Use `dp-*` tokens only. No raw hex in components.
- Do not hard-code `black` or `white`. Use `dp-on-accent` or `dp-text`.
- Status colours carry meaning. Pair them with text or an icon.
- A budget that is only a target (a fleet type's "targets") is drawn in `--dp-text-2`, never in a status colour, and its words say *target*: passing it is no overrun (`BUDGET_COLOR.target`, `src/canvas/overlay/timeline.ts`).
- A budget within its limits takes no status colour: its figure and its bar are `--dp-text-2` (`BUDGET_COLOR.ok`), as colour marks what is not normal. Past 80% it takes `--dp-wait`; past the budget `--dp-danger`, with a triangle mark and the word *over* ("66 / 25 min over"), never the colour alone. The clock does not charge an agent for the person's delay: while it is held by a dialog only the user answers (a permission, an expired login) its budget is paused, whoever else works (`pausedMs`, `src/mission/clock.ts`).

## Deprecated aliases

These names still work. New code uses the base token.

- `--dp-surface-2` becomes `--dp-surface`.
- `--dp-command` becomes `--dp-surface`.
- `--dp-selected` becomes `--dp-accent-soft`.
- `--dp-working` becomes `--dp-accent`.
- `--dp-waiting` becomes `--dp-wait`.
- `--dp-idle` becomes `--dp-text-3`.
- `--dp-done`, `--dp-live` become `--dp-ok`.
- `--dp-glow-1`, `--dp-glow-2`, `--dp-glow-3` are `transparent`: glows are retired.

Removed, no longer defined: `--dp-glass`, `--dp-glass-strong`, `--dp-glass-hi`. (`--dp-glass-edge` is defined again, by the Glass palette alone, with its other `--dp-glass-*` tokens.)
