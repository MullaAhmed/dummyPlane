// The pages of the Chat view that are dummyPlane's own in its window: what leads to one (a button, a shortcut, a link, the
// page's own search) opens the app's instead. Asked in one place, the page's router (the patch of mainAppLocation.ts). A
// paired browser has no such page beside it, and keeps the page's.

export type AppPage = "usage" | "settings";

const PAGES: Readonly<Record<string, AppPage>> = { "/usage": "usage" };

const asked = (options: unknown) => (typeof options === "object" && options !== null ? options : {}) as { to?: unknown; href?: unknown; hash?: unknown };

const pathOf = (options: unknown): string | null => {
  const { to, href } = asked(options);
  const target = typeof href === "string" ? href : to;
  return typeof target === "string" && target.startsWith("/") ? target.replace(/[?#].*$/, "").replace(/\/+$/, "") : null;
};

/** The app's page a navigation of the page's router leads to, by its `to` or its `href`; null for one that stays in the page. */
export function appPageOf(options: unknown): AppPage | null {
  const path = pathOf(options);
  if (path === null) return null;
  if (path === "/settings" || path.startsWith("/settings/")) return "settings";
  return Object.hasOwn(PAGES, path) ? PAGES[path] : null;
}

/** Which of the page's settings such a navigation asks for: the page's name after /settings/, and the row its hash names. */
export function settingAsked(options: unknown): { page: string; row: string } {
  const { href, hash } = asked(options);
  const written = typeof hash === "string" ? hash : typeof href === "string" && href.includes("#") ? href.slice(href.indexOf("#") + 1) : "";
  return { page: (pathOf(options) ?? "").split("/")[2] ?? "", row: written.replace(/^#/, "") };
}
