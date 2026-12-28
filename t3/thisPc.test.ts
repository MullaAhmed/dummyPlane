import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyEdits } from "./edits.mjs";

const manifest = JSON.parse(readFileSync(join(__dirname, "manifest.json"), "utf8"));
const FILE = "apps/web/src/remoteOpen.ts";

describe("Open in an editor, from a page of this PC", () => {
  const patch = manifest.patches[FILE];

  it("takes a name under .localhost for this PC, and no other name", () => {
    // The patched condition itself, asked as upstream's code asks it.
    const condition = /if \((hostname !== null && .*)\) \{/.exec(patch?.edits[0]?.[1] ?? "")?.[1];
    expect(condition).toBeDefined();
    const loopback = (name: string) => ["127.0.0.1", "::1", "localhost"].includes(name);
    const isThisPc = new Function("hostname", "isLoopbackHostname", `return ${condition};`);
    for (const name of ["dp-x.localhost", "dummyplane.localhost", "localhost", "127.0.0.1"]) expect(isThisPc(name, loopback), name).toBe(true);
    for (const name of ["192.168.1.20", "10.0.0.5", "pc.tail1234.ts.net", "evillocalhost", "localhost.example.com", null]) expect(isThisPc(name, loopback), String(name)).toBe(false);
  });

  it("is laid in by a patch that still fits upstream's file, where its source is here", () => {
    expect(patch.upstreamBlob).toBe(manifest.upstream[FILE]);
    const file = join(__dirname, "..", "vendor", "t3code", ...FILE.split("/"));
    if (!existsSync(file)) return;
    expect(applyEdits(readFileSync(file, "utf8"), patch.edits).ok).toBe(true);
  });
});
