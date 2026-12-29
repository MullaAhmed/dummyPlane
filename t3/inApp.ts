// The pages of the Chat view that are dummyPlane's own in its window: what leads to one (a button, a shortcut, a link, the
// page's own search) opens the app's instead. Asked in one place, the page's router (the patch of mainAppLocation.ts). A
// paired browser has no such page beside it, and keeps the page's.

export type AppPage = "usage";

const PAGES: Readonly<Record<string, AppPage>> = { "/usage": "usage" };

/** The app's page a navigation of the page's router leads to, by its `to` or its `href`; null for one that stays in the page. */
export function appPageOf(options: unknown): AppPage | null {
  const { to, href } = (typeof options === "object" && options !== null ? options : {}) as { to?: unknown; href?: unknown };
  const target = typeof href === "string" ? href : to;
  if (typeof target !== "string" || !target.startsWith("/")) return null;
  const path = target.replace(/[?#].*$/, "").replace(/\/+$/, "");
  return Object.hasOwn(PAGES, path) ? PAGES[path] : null;
}
