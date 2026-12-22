// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { appOrigins, parentOriginOf } from "./handshake";

const page = (meta: string | null) => {
  const doc = document.implementation.createHTMLDocument("page");
  if (meta !== null) doc.head.innerHTML = `<meta name="dp-app-origins" content="${meta}">`;
  return doc;
};

describe("the page learns who frames it (N5)", () => {
  it("takes the app's origins from what its own server wrote, and none without", () => {
    expect(appOrigins(page("http://tauri.localhost https://tauri.localhost tauri://localhost"))).toEqual([
      "http://tauri.localhost",
      "https://tauri.localhost",
      "tauri://localhost",
    ]);
    expect(appOrigins(page(null))).toEqual([]);
    // A wildcard or a path is no origin.
    expect(appOrigins(page("http://localhost:* http://a.b/c"))).toEqual([]);
  });

  it("learns its parent's origin from the parent's own hello, whatever the referrer says", () => {
    const parent = {};
    const allowed = ["http://tauri.localhost"];
    const hello = { source: parent, origin: "http://tauri.localhost", data: { dp: "hello" } };
    expect(parentOriginOf(hello, parent, allowed)).toBe("http://tauri.localhost");
    // Another origin, another window, another message: no parent.
    expect(parentOriginOf({ ...hello, origin: "http://evil.localhost" }, parent, allowed)).toBeNull();
    expect(parentOriginOf({ ...hello, source: {} }, parent, allowed)).toBeNull();
    expect(parentOriginOf({ ...hello, data: { dp: "open", path: "/x" } }, parent, allowed)).toBeNull();
    expect(parentOriginOf({ ...hello, data: null }, parent, allowed)).toBeNull();
    // A page its server wrote no origins into takes none.
    expect(parentOriginOf(hello, parent, [])).toBeNull();
  });
});
