import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { giveRandomUuid } from "./randomUuid";

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

it("gives a page over plain HTTP the ids it has no function for", () => {
  // What a browser leaves such a page of `crypto`.
  const page: { getRandomValues: Crypto["getRandomValues"]; randomUUID?: Crypto["randomUUID"] } = { getRandomValues: (into) => crypto.getRandomValues(into) };
  giveRandomUuid(page);
  const ids = Array.from({ length: 500 }, () => page.randomUUID!());
  for (const id of ids) expect(id).toMatch(V4);
  expect(new Set(ids).size).toBe(ids.length);
});

it("leaves the browser's own where there is one", () => {
  const own = () => "00000000-0000-4000-8000-000000000000" as const;
  const page = { getRandomValues: crypto.getRandomValues.bind(crypto), randomUUID: own };
  giveRandomUuid(page);
  expect(page.randomUUID).toBe(own);
});

it("comes before anything else in both pages a browser opens", () => {
  for (const page of ["src/follower/main.tsx", "t3/bridge.ts"]) {
    const first = /^import\s[^;]*;/m.exec(readFileSync(join(process.cwd(), page), "utf8"))![0];
    expect(first, page).toMatch(/lib\/randomUuid";$/);
  }
});
