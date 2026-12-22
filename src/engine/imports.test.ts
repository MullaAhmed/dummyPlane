import { describe, expect, it } from "vitest";
import { heldImport, isImported, markGating } from "./imports";

const SESSION = "11111111-2222-4333-8444-555555555555";
const on = (instanceId: string) => ({ modelSelection: { instanceId, model: "m" } });

describe("the imports nothing but the gate touches", () => {
  it("holds an import the engine brought on its own instance: full access, no guard, maybe a chat's own session", () => {
    expect(isImported(`import:claudeAgent:${SESSION}`)).toBe(true);
    expect(heldImport(`import:claudeAgent:${SESSION}`, on("claudeAgent"))).toBe(true);
    // A row not read yet is held too: nothing proves it gated.
    expect(heldImport(`import:claudeAgent:${SESSION}`, undefined)).toBe(true);
  });

  it("lets go an import moved onto a kit of dummyPlane's, and never holds a chat dummyPlane started", () => {
    expect(heldImport(`import:claudeAgent:${SESSION}`, on("dp-1a2b3c"))).toBe(false);
    expect(heldImport("6db5df2b-eaf3-4b6f-9928-19af504ac151", on("claudeAgent"))).toBe(false);
  });

  it("holds one in full access whatever it stands on: dummyPlane never gives it", () => {
    expect(heldImport(`import:claudeAgent:${SESSION}`, { ...on("dp-1a2b3c"), runtimeMode: "full-access" })).toBe(true);
  });

  it("holds one while it is being gated, even on its kit already", () => {
    const id = `import:claudeAgent:${SESSION}`;
    markGating(id, true);
    expect(heldImport(id, on("dp-1a2b3c"))).toBe(true);
    markGating(id, false);
    expect(heldImport(id, on("dp-1a2b3c"))).toBe(false);
  });
});
