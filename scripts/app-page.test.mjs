import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { expect, it } from "vitest";
import { holdBack } from "./app-page.mjs";

// As the build leaves it: its script, what that needs, and the styles.
const SOURCE = readFileSync(fileURLToPath(new URL("../app.html", import.meta.url)), "utf8").replace("/src/follower/main.tsx", "/assets/app-1.js");
const BUILT = SOURCE.replace("</head>", '<link rel="modulepreload" crossorigin href="/assets/canvas-1.js">\n<link rel="stylesheet" crossorigin href="/assets/app-1.css">\n</head>');
const PAGE = holdBack(BUILT, "document.painted = true;");

/** Opens the page on a screen: what it asks for, and where it goes. */
function open(innerWidth, innerHeight, page = PAGE) {
  const asked = [...page.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/g)].map((one) => one[1]).filter((url) => !url.includes("favicon"));
  const went = [];
  const location = { replace: (to) => void went.push(to) };
  const document = { createElement: (tag) => ({ tag, attrs: {}, setAttribute(name, value) { this.attrs[name] = value; } }), head: { appendChild: (one) => asked.push(one.attrs.src ?? one.attrs.href) } };
  for (const [, script] of page.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) vm.runInNewContext(script, { window: { innerWidth, innerHeight }, location, document });
  return { asked, went, painted: document.painted === true };
}

it("asks for nothing on a small screen, and goes to the chats", () => {
  for (const [width, height] of [[390, 844], [844, 390], [959, 1200], [1200, 499]]) expect(open(width, height)).toEqual({ asked: [], went: ["/"], painted: false });
});

it("asks for all of it on a large one, the styles first", () => {
  expect(open(960, 500)).toEqual({ asked: ["/assets/app-1.css", "/assets/canvas-1.js", "/assets/app-1.js"], went: [], painted: true });
});

it("would be caught asking, were a file left in the page", () => {
  expect(open(390, 844, BUILT).asked).toHaveLength(3);
});

it("takes a file out however its tag is written", () => {
  const page = holdBack(SOURCE.replace("</head>", '<LINK REL="stylesheet" HREF="/assets/app-1.css">\n<SCRIPT SRC="/assets/more-1.js"></SCRIPT >\n</head>'), "document.painted = true;");
  expect(page.toLowerCase()).not.toContain("<script src");
  expect(page.toLowerCase()).not.toContain("</script >");
  expect(open(390, 844, page).asked).toEqual([]);
  expect(open(960, 500, page).asked).toEqual(["/assets/app-1.css", "/assets/more-1.js", "/assets/app-1.js"]);
});

it("refuses a page it cannot hold back, and text that would end its script", () => {
  expect(() => holdBack("<head></head>", "")).toThrow(/no script/);
  expect(() => holdBack('<script type="module" src="/a.js"></script>', "")).toThrow(/no place/);
  expect(holdBack(BUILT, 'var a = "</script>";')).toContain('var a = "<\\/script>";');
});
