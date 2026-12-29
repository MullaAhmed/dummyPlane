import { describe, expect, it } from "vitest";
import { findT3Link, openLinkOf, parseLink, parseOpenLink, parseT3Link, t3ThreadLink, threadLink } from "./t3Link";

const ENV = "42918a75-1b2c-4d3e-8f90-0123456789ab";
const THREAD = "a146d979-0b1c-4d2e-9f30-abcdefabcdef";
const ref = { environmentId: ENV, threadId: THREAD };

describe("parseT3Link", () => {
  it("reads upstream's copied link, dropping its query and hash", () => {
    expect(parseT3Link(`https://app.t3.codes/threads/${ENV}/${THREAD}`)).toEqual(ref);
    expect(parseT3Link(`https://app.t3.codes/threads/${ENV}/${THREAD}/?x=1#top`)).toEqual(ref);
    expect(parseT3Link(`  https://APP.T3.CODES/threads/${ENV.toUpperCase()}/${THREAD}  `)).toEqual(ref);
  });

  it("reads a page an upstream server serves, and a linked thread", () => {
    expect(parseT3Link(`http://127.0.0.1:3773/${ENV}/${THREAD}`)).toEqual(ref);
    expect(parseT3Link(`http://my-pc.local:8080/linked/${THREAD.replace("a146", "b146")}/${ENV}/${THREAD}`)).toEqual(ref);
  });

  it("reads an import's thread id, its colons encoded or not", () => {
    const id = `import:claudeAgent:${THREAD}`;
    expect(parseT3Link(`https://app.t3.codes/threads/${ENV}/${id}`)?.threadId).toBe(id);
    expect(parseT3Link(`https://app.t3.codes/threads/${ENV}/${encodeURIComponent(id)}`)?.threadId).toBe(id);
  });

  it.each([
    ["another host", `https://app.t3.codes.evil.com/threads/${ENV}/${THREAD}`],
    ["the host in a path", `https://evil.com/app.t3.codes/threads/${ENV}/${THREAD}`],
    ["a user name before the host", `https://app.t3.codes@evil.com/threads/${ENV}/${THREAD}`],
    ["a user on the real host", `https://x:y@app.t3.codes/threads/${ENV}/${THREAD}`],
    ["plain http to the hosted page", `http://app.t3.codes/threads/${ENV}/${THREAD}`],
    ["a port on the hosted page", `https://app.t3.codes:444/threads/${ENV}/${THREAD}`],
    ["another route", `https://app.t3.codes/settings/${ENV}/${THREAD}`],
    ["an extra segment", `https://app.t3.codes/threads/${ENV}/${THREAD}/delete`],
    ["a server page without a port", `http://evil.com/${ENV}/${THREAD}`],
    ["a bad environment id", `https://app.t3.codes/threads/not-a-uuid/${THREAD}`],
    ["a thread id with a slash", `https://app.t3.codes/threads/${ENV}/a%2Fb`],
    ["a thread id with dots", `https://app.t3.codes/threads/${ENV}/..`],
    ["a thread id with a space", `https://app.t3.codes/threads/${ENV}/a%20b`],
    ["a thread id with a quote", `https://app.t3.codes/threads/${ENV}/a%22b`],
    ["a too long thread id", `https://app.t3.codes/threads/${ENV}/${"a".repeat(201)}`],
    ["an empty segment", `https://app.t3.codes/threads//${ENV}/${THREAD}`],
    ["a script", `javascript:alert(1)//app.t3.codes/threads/${ENV}/${THREAD}`],
    ["a file", `file:///C:/threads/${ENV}/${THREAD}`],
    ["a giant link", `https://app.t3.codes/threads/${ENV}/${THREAD}?${"x".repeat(3000)}`],
    ["a newline inside", `https://app.t3.codes/threads/${ENV}/${THREAD}\nrm -rf`],
    ["words", "hello"],
  ])("refuses %s", (_, text) => {
    expect(parseT3Link(text)).toBeNull();
  });
});

describe("parseOpenLink", () => {
  const inner = `https://app.t3.codes/threads/${ENV}/${THREAD}`;

  it("reads a hand-off, with or without its slashes, and ignores other parameters", () => {
    expect(parseOpenLink(`dummyplane://open?url=${encodeURIComponent(inner)}`)).toEqual(ref);
    expect(parseOpenLink(`dummyplane:open?url=${encodeURIComponent(inner)}`)).toEqual(ref);
    expect(parseOpenLink(`DUMMYPLANE://open/?url=${encodeURIComponent(inner)}&send=hi&mode=full-access&cwd=C:%5C`)).toEqual(ref);
  });

  it.each([
    ["two urls", `dummyplane://open?url=${encodeURIComponent(inner)}&url=${encodeURIComponent(inner)}`],
    ["no url", "dummyplane://open?thread=x"],
    ["another verb", `dummyplane://send?url=${encodeURIComponent(inner)}`],
    ["a path after open", `dummyplane://open/run?url=${encodeURIComponent(inner)}`],
    ["a path that is no thread", "dummyplane://open/new?prompt=hi"],
    ["a thread of a bad environment", `dummyplane://open/threads/nope/${THREAD}`],
    ["a segment too many", `dummyplane://open/threads/${ENV}/${THREAD}/delete`],
    ["a nested hand-off", `dummyplane://open?url=${encodeURIComponent(`dummyplane://open?url=${encodeURIComponent(inner)}`)}`],
    ["a hostile inner link", `dummyplane://open?url=${encodeURIComponent(`https://evil.com/threads/${ENV}/${THREAD}`)}`],
    ["a node link", "dummyplane://terminal/abc"],
  ])("refuses %s", (_, text) => {
    expect(parseOpenLink(text)).toBeNull();
  });

  it("parseLink takes both forms", () => {
    expect(parseLink(inner)).toEqual(ref);
    expect(parseLink(openLinkOf(ref))).toEqual(ref);
  });
});

describe("links out", () => {
  it("gives dummyPlane's own link, which reads back, never one to upstream's site", () => {
    for (const threadId of [THREAD, `import:claudeAgent:${THREAD}`]) {
      const link = threadLink({ environmentId: ENV, threadId });
      expect(link).toBe(`dummyplane://open/threads/${ENV}/${threadId}`);
      expect(parseLink(link)).toEqual({ environmentId: ENV, threadId });
      // As the Chat view writes it: every reserved character escaped.
      expect(parseLink(link.replace(threadId, encodeURIComponent(threadId)))).toEqual({ environmentId: ENV, threadId });
    }
    expect(findT3Link(`see (${threadLink(ref)}) please`)?.ref).toEqual(ref);
  });

  it("writes upstream's form and the hand-off, which read back", () => {
    expect(t3ThreadLink(ref)).toBe(`https://app.t3.codes/threads/${ENV}/${THREAD}`);
    const imported = { environmentId: ENV, threadId: `import:claudeAgent:${THREAD}` };
    expect(parseT3Link(t3ThreadLink(imported))).toEqual(imported);
    expect(parseLink(openLinkOf(imported))).toEqual(imported);
  });
});

describe("findT3Link", () => {
  it("finds the link in a paste with words around it", () => {
    expect(findT3Link(`look at (https://app.t3.codes/threads/${ENV}/${THREAD}) please`)?.ref).toEqual(ref);
    expect(findT3Link("https://example.com/a then nothing")).toBeNull();
  });
});
