import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { browserHere, browserWhy, ON_PC, tookByApp } from "./browserHere";

const TOOK = "Opened in dummyPlane's own browser, in this panel";

describe("which browser the page's panel shows", () => {
  it("is the app's for a chat with a card, the engine's while the app's is off, and none in a browser beside the app's", () => {
    const at = { native: false, onPc: false, card: false, engine: true };
    expect(browserHere(at)).toBe(true);
    expect(browserHere({ ...at, engine: false })).toBe(false);
    expect(browserHere({ ...at, native: true })).toBe(false);
    expect(browserHere({ ...at, native: true, card: true, engine: false })).toBe(true);
    expect(browserHere({ ...at, onPc: true, card: true })).toBe(false);
  });

  it("says why there is none only where it is dummyPlane's doing", () => {
    expect(browserWhy(false, false)).toBeUndefined();
    expect(browserWhy(false, true)).toBe(ON_PC);
    expect(browserWhy(true, false)).toMatch(/card/);
  });

  it("tells a tab the app's browser took from one that opened nowhere", () => {
    expect(tookByApp({ message: TOOK }, true, TOOK)).toBe(true);
    expect(tookByApp(new Error("The browser is off for this project"), true, TOOK)).toBe(false);
    expect(tookByApp({ message: TOOK }, false, TOOK)).toBe(false);
    expect(tookByApp(undefined, true, null)).toBe(false);
  });
});

describe("'Open a surface' lists nothing the gate refuses", () => {
  const read = (path: string) => JSON.parse(readFileSync(join(__dirname, path), "utf8"));
  const gate = read("gate.json") as { rpc: Record<string, string>; commands: Record<string, string> };
  const { patches } = read("manifest.json") as { patches: Record<string, { edits: [string, string][] }> };
  const editsOf = (file: string) => patches[`apps/web/src/components/${file}`]?.edits ?? [];

  it("no Device, in the empty panel and in the + menu", () => {
    expect(gate.rpc["device.list"]).toBe("refuse");
    expect(editsOf("RightPanelTabs.tsx").filter(([find, put]) => find.includes("onClick: props.onAddDevice") && put === "")).toHaveLength(2);
  });

  it("no side chat by any way, and no fork from a reply", () => {
    expect(gate.commands["thread.fork"]).toBe("refuse");
    const edits = editsOf("ChatView.tsx");
    for (const what of ["sideChatsOffered", "sideChatDisabledReason", "onForkFromRun"]) expect(edits.some(([find, put]) => find.includes(what) && put.includes("__dpBridge")), what).toBe(true);
  });
});
