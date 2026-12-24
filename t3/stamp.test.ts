import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, expect, it } from "vitest";
// @ts-expect-error a plain script, with no types.
import { readStamp, STAMP, writeStamp } from "./stamp.mjs";

const out = fs.mkdtempSync(path.join(os.tmpdir(), "dp-stamp-"));
const file = path.join(out, STAMP);
afterEach(() => fs.rmSync(file, { force: true }));

it("tells a client built from these sources from an older one, and from one with no stamp", () => {
  expect(readStamp(out)).toBeNull();
  writeStamp(out, ["t3/bridge.ts"]);
  const fresh = readStamp(out);
  expect(fresh.changed).toEqual([]);
  // What the build says it took, and what decides it.
  expect(fresh.files).toEqual(expect.arrayContaining(["t3/bridge.ts", "t3/manifest.json", "t3/lock.json"]));
  const stamped = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, string>;
  fs.writeFileSync(file, JSON.stringify({ ...stamped, "t3/bridge.ts": "older", "t3/gone.ts": "gone" }));
  expect(readStamp(out).changed).toEqual(["t3/bridge.ts", "t3/gone.ts"]);
});
