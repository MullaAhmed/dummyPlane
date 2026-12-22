import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error the extension is plain JavaScript, loaded by the browser as it is
import { handoffOf, threadLinkOf } from "../../extension/link.js";

const LINK = "https://app.t3.codes/threads/42918a75-371a-4078-96b5-759aaeb313ed/a146d979-c250-406d-ad49-b0c9e7b45050";

describe("the browser extension", () => {
  it("asks for the thread site and the right-click menu, and nothing more", () => {
    const manifest = JSON.parse(readFileSync("extension/manifest.json", "utf8"));
    expect(manifest.permissions).toEqual(["contextMenus"]);
    expect(manifest.host_permissions).toEqual(["https://app.t3.codes/*"]);
    expect(manifest).not.toHaveProperty("content_scripts");
    for (const file of [manifest.background.service_worker, ...Object.values<string>(manifest.icons)]) expect(readFileSync(`extension/${file}`).length).toBeGreaterThan(0);
  });
  it("hands over a thread's link alone, without what else the address holds", () => {
    expect(threadLinkOf(`${LINK}/?token=x#y`)).toBe(LINK);
    expect(handoffOf(LINK)).toBe(`dummyplane://open?url=${encodeURIComponent(LINK)}`);
  });
  it.each(["http://app.t3.codes/threads/a/b", LINK.replace("app.t3.codes", "app.t3.codes.example.com"), LINK.replace("https://", "https://me@"), LINK.replace(".codes", ".codes:8443"), `${LINK}/more`, LINK.replace("/threads/", "/settings/"), "javascript:alert(1)", `${LINK}\n`, undefined])("takes no other address: %s", (url) => {
    expect(threadLinkOf(url)).toBeNull();
  });
});
