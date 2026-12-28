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

/** Every colour the client is given, from the tokens `token` reads: the page's roles, then its older names. */
export function clientColours(token: (name: string) => string): Record<string, string> {
  const roles = Object.fromEntries(
    Object.entries(ROLES).flatMap(([role, ours]) => {
      const value = typeof ours === "function" ? ours(token) : (ours.map(token).find(Boolean) ?? "");
      return value ? [[role, value]] : [];
    }),
  );
  return {
    ...Object.fromEntries(Object.entries(roles).map(([role, value]) => [`--app-theme-${role}`, value])),
    ...Object.fromEntries(Object.entries(PLAIN).flatMap(([name, role]) => (roles[role] ? [[name, roles[role]]] : []))),
  };
}
