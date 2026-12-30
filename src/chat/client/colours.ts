/**
 * The client's colours, from the app's tokens: read off the app's own root, so a theme change carries over. The page draws every
 * surface (sidebar, composer, panels, menus, dialogs, code, diffs) from its theme roles (`--app-theme-*`,
 * apps/web/src/themePalette.ts, mapped onto its tokens in its index.css), so each role is given: one it is not given keeps
 * the colour of the page's own theme, dark text on a dark composer in our light palette. Each role names our tokens in order,
 * the first one set wins. Contrast: chatTheme.test.ts.
 */
type Role = string[] | ((token: (name: string) => string) => string);
// The surface as the root reads it, opaque: the app's glass tints panes, never the root's tokens.
const SOLID = ["--dp-surface"];
/** The page's sidebar and header: in light, the opaque ground of our own panes beside them, so no seam shows (theme/tokens.css). */
const CHROME = ["--dp-client-chrome", ...SOLID];
const mix = (a: string, share: number, b: string) => (token: (name: string) => string) => `color-mix(in srgb, ${token(a)} ${share}%, ${token(b)})`;
const ROLES: Record<string, Role> = {
  canvas: ["--dp-canvas"],
  chrome: CHROME,
  toolbar: CHROME,
  "toolbar-foreground": ["--dp-text"],
  "toolbar-border": ["--dp-line"],
  "toolbar-control": ["--dp-hover"],
  "toolbar-control-foreground": ["--dp-text-2"],
  "toolbar-control-hover": ["--dp-hover"],
  surface: SOLID,
  "surface-raised": SOLID,
  "surface-overlay": SOLID,
  text: ["--dp-text"],
  "text-muted": ["--dp-text-2"],
  border: ["--dp-line"],
  input: ["--dp-field-edge", "--dp-line-strong"],
  focus: ["--dp-accent"],
  accent: ["--dp-accent"],
  "accent-foreground": ["--dp-on-accent"],
  secondary: ["--dp-hover"],
  "secondary-foreground": ["--dp-text"],
  muted: ["--dp-hover"],
  "muted-foreground": ["--dp-text-2"],
  placeholder: ["--dp-text-2"],
  "secondary-label": ["--dp-text-2"],
  "icon-muted": ["--dp-text-2"],
  error: ["--dp-danger"],
  // The page writes its status words and draws its status marks (a chat that failed, one that waits) in these: coloured, as there.
  "error-foreground": mix("--dp-danger", 75, "--dp-text"),
  "error-surface": mix("--dp-danger", 14, "--dp-canvas"),
  warning: ["--dp-wait"],
  "warning-foreground": mix("--dp-wait", 75, "--dp-text"),
  "warning-surface": mix("--dp-wait", 14, "--dp-canvas"),
  update: ["--dp-accent"],
  "update-foreground": ["--dp-on-accent"],
  "update-surface": ["--dp-accent-soft"],
  "accent-surface": ["--dp-hover"],
  "accent-surface-foreground": ["--dp-text"],
  "message-surface": ["--dp-accent-soft"],
  "message-foreground": ["--dp-text"],
  "message-action": ["--dp-accent"],
  "message-action-foreground": ["--dp-on-accent"],
  "message-action-hover": mix("--dp-accent", 88, "--dp-canvas"),
  // Opaque: the page lays a file's ground several times over itself, and a tint seen through grew to a grey slab.
  "code-background": mix("--dp-text", 6, "--dp-canvas"),
  "code-foreground": ["--dp-text"],
  "search-match-background": ["--dp-selection"],
  "search-match-foreground": ["--dp-text"],
  "search-match-active-background": ["--dp-accent"],
  "search-match-active-foreground": ["--dp-on-accent"],
  sidebar: CHROME,
  "sidebar-foreground": ["--dp-text"],
  "sidebar-muted-foreground": ["--dp-text-2"],
  "sidebar-control-surface": ["--dp-hover"],
  "sidebar-row-hover": ["--dp-hover"],
  "sidebar-row-active": ["--dp-accent-soft"],
  "sidebar-row-selected": ["--dp-accent-soft"],
  "sidebar-border": ["--dp-line"],
};
/**
 * On the app's background (`./ground.ts`) the page is a pane: what it lays over its ground are the veils a pane holds, worked
 * out so that every ink reads on them over any picture (theme/glass.ts), and what must hide what is under it takes the
 * pane's opaque reading.
 */
const VEIL = ["--dp-glass-hover"];
const CHOSEN = ["--dp-glass-soft"];
const PANE = ["--dp-glass-solid"];
/**
 * What is left of a veil where another of the same ink lies under it already: a chosen row of the list, which has a tint of
 * its own, is as light as one on the bare pane, the lightest the inks were worked out for.
 */
const over = (veil: string, laid: string) => (token: (name: string) => string) => {
  const [whole, under] = [veil, laid].map((name) => /^(rgba\(.+,\s*)([\d.]+)\)$/.exec(token(name)));
  if (!whole || !under || whole[1] !== under[1]) return token(veil);
  return `${whole[1]}${Math.max(0, Math.floor((1 - (1 - Number(whole[2])) / (1 - Number(under[2]))) * 1000) / 1000)})`;
};
const ON_PICTURE: Record<string, Role> = {
  canvas: PANE,
  chrome: PANE,
  toolbar: PANE,
  sidebar: PANE,
  "toolbar-control": VEIL,
  "toolbar-control-hover": VEIL,
  secondary: VEIL,
  muted: VEIL,
  "accent-surface": VEIL,
  "sidebar-control-surface": VEIL,
  "sidebar-row-hover": VEIL,
  "sidebar-row-active": over("--dp-glass-soft", "--dp-client-side"),
  "sidebar-row-selected": over("--dp-glass-soft", "--dp-client-side"),
  "message-surface": CHOSEN,
};
/** What the page's own rules lay on that background (t3/cohesive.css, `data-dp-ground`): the list's tint and the plate code stands on. */
const LAID: Record<string, Role> = {
  "--dp-side": ["--dp-client-side"],
  "--dp-plate": (token) => `color-mix(in srgb, ${token("--dp-canvas")} 55%, transparent)`,
  // Laid on the pane's opaque reading: seen through, over the lightest picture, the words selected fell to 3.8:1.
  "--dp-selection": (token) => {
    const tint = /^rgba\((.+),\s*([\d.]+)\)$/.exec(token("--dp-selection"));
    return tint ? `color-mix(in srgb, rgb(${tint[1]}) ${Math.round(Number(tint[2]) * 100)}%, ${token("--dp-glass-solid")})` : token("--dp-selection");
  },
};
/**
 * The app's own tokens, for the page's parts that take its look (t3/framed.css): what floats over the page, its fields, its
 * marks. As the app's own menus and dialogs read them, on a plain background and on a picture.
 */
const OURS: Record<string, Role> = {
  // The one glass: what stands on the page takes a pane's own tint and blur (the blur is --dp-over-blur's).
  "--dp-pane": ["--dp-glass-pane"],
  "--dp-over": ["--dp-glass-over"],
  "--dp-over-blur": ["--dp-glass-blur"],
  "--dp-over-hover": ["--dp-glass-hover"],
  "--dp-over-chosen": CHOSEN,
  "--dp-float-edge": ["--dp-float-edge"],
  "--dp-float-shadow": (token) => `${token("--dp-glass-light")}, ${token("--dp-glass-shadow")}`,
  "--dp-line": ["--dp-line"],
  "--dp-line-strong": ["--dp-line-strong"],
  "--dp-field": ["--dp-glass-field"],
  "--dp-field-edge": ["--dp-field-edge"],
  "--dp-field-edge-hover": ["--dp-field-edge-hover"],
  "--dp-scrim": ["--dp-scrim"],
  "--dp-selection": ["--dp-selection"],
  "--dp-ink": ["--dp-accent-ink"],
  "--dp-text-3": ["--dp-text-3"],
  "--dp-ok": ["--dp-ok"],
  "--dp-wait": ["--dp-wait"],
  "--dp-danger": ["--dp-danger"],
  "--dp-danger-on-soft": ["--dp-danger-on-soft"],
};
/** The page's status words are the app's own, not drawn toward the ink. */
const IN_APP: Record<string, Role> = {
  "error-foreground": ["--dp-danger"],
  "error-surface": mix("--dp-danger", 10, "--dp-canvas"),
  "warning-foreground": ["--dp-wait"],
  "warning-surface": mix("--dp-wait", 10, "--dp-canvas"),
};
/** The page's older names, read where no theme of its own is applied. */
const PLAIN: Record<string, string> = {
  "--background": "canvas",
  "--foreground": "text",
  "--card": "surface",
  "--card-foreground": "text",
  "--popover": "surface-overlay",
  "--popover-foreground": "text",
  "--muted": "muted",
  "--muted-foreground": "muted-foreground",
  "--border": "border",
  "--input": "input",
  "--primary": "accent",
  "--message-surface": "message-surface",
  "--primary-foreground": "accent-foreground",
  "--ring": "focus",
  "--sidebar": "sidebar",
  "--sidebar-foreground": "sidebar-foreground",
};

/** What the page stands on: its own plain ground, or the app's background, a picture. The app's window and a paired browser alike. */
export type PageAt = "window" | "picture";

/** Every colour the client is given, from the tokens `token` reads: the page's roles, then its older names, then the app's own tokens. */
export function clientColours(token: (name: string) => string, at: PageAt = "window"): Record<string, string> {
  const read = (all: Record<string, Role>) =>
    Object.fromEntries(
      Object.entries(all).flatMap(([role, ours]) => {
        const value = typeof ours === "function" ? ours(token) : (ours.map(token).find(Boolean) ?? "");
        return value ? [[role, value]] : [];
      }),
    );
  const roles = read({ ...ROLES, ...IN_APP, ...(at === "picture" ? ON_PICTURE : {}) });
  return {
    ...read(OURS),
    ...(at === "picture" ? read(LAID) : {}),
    ...Object.fromEntries(Object.entries(roles).map(([role, value]) => [`--app-theme-${role}`, value])),
    ...Object.fromEntries(Object.entries(PLAIN).flatMap(([name, role]) => (roles[role] ? [[name, roles[role]]] : []))),
  };
}
