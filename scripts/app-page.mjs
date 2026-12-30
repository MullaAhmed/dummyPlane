import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * app.html, the whole app in a browser: every file the build put in the page is taken out of it and handed to its one script,
 * which asks for them only on a screen large enough. A phone that opens the address loads the page's few lines and goes on
 * to the chats. The first paint's script goes in it too, so that nothing else is asked for before the size is known.
 */
const TAG = /<(script|link)\b([^>]*)>(?:\s*<\/script\b[^>]*>)?\s*/gi;
const ATTR = /([\w-]+)(?:="([^"]*)")?/g;
/** Where the page's script takes them. */
const HELD = "/* held */ []";
const FIRST_PAINT = "/* first-paint */";
const LATER = new Set(["modulepreload", "stylesheet", "preload"]);

/** @param {string} html @param {string} firstPaint */
export function holdBack(html, firstPaint) {
  /** @type {{ tag: string, attrs: Record<string, string | true> }[]} */
  const held = [];
  const kept = [];
  let from = 0;
  for (const one of html.matchAll(TAG)) {
    const tag = one[1].toLowerCase();
    /** @type {Record<string, string | true>} */
    const attrs = {};
    for (const [, name, value] of one[2].matchAll(ATTR)) attrs[name.toLowerCase()] = value ?? true;
    if (tag === "script" ? attrs.src === undefined : !LATER.has(String(attrs.rel))) continue;
    held.push({ tag, attrs });
    kept.push(html.slice(from, one.index));
    from = one.index + one[0].length;
  }
  const page = kept.join("") + html.slice(from);
  if (!held.some((one) => one.tag === "script")) throw new Error("app.html: no script to hold back");
  // Styles first: a page drawn before them would flash.
  held.sort((a, b) => Number(b.attrs.rel === "stylesheet") - Number(a.attrs.rel === "stylesheet"));
  // Inside a script: nothing in it may end it.
  const safe = (/** @type {string} */ text) => text.replace(/<\/(script)/gi, "<\\/$1");
  for (const place of [HELD, FIRST_PAINT]) if (!page.includes(place)) throw new Error("app.html: its script has no place for what is held back");
  return page.replace(HELD, () => safe(JSON.stringify(held))).replace(FIRST_PAINT, () => safe(firstPaint));
}

/** @returns {import("vite").Plugin} */
export function appPage() {
  const firstPaint = () => readFileSync(fileURLToPath(new URL("../public/first-paint.js", import.meta.url)), "utf8");
  return {
    name: "dummyplane-app-page",
    apply: "build",
    transformIndexHtml: { order: "post", handler: (html, { filename }) => (filename.replace(/\\/g, "/").endsWith("/app.html") ? holdBack(html, firstPaint()) : html) },
  };
}
