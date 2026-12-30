import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

/** Every name written twice in one object of `json`, which `JSON.parse` takes without a word, keeping the last. */
function writtenTwice(json: string): string[] {
  const twice: string[] = [];
  const open: (Set<string> | null)[] = [];
  // Strings whole, so that no brace or colon inside one counts.
  for (const [, text, colon, mark] of json.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|([{}[\]])/g)) {
    if (mark === "{") open.push(new Set());
    else if (mark === "[") open.push(null);
    else if (mark) open.pop();
    else if (colon) {
      const names = open.at(-1)!;
      if (names.has(text!)) twice.push(JSON.parse(text!) as string);
      names.add(text!);
    }
  }
  return twice;
}

it("sees a name written twice, in the same object only", () => {
  expect(writtenTwice('{"a":{"b":"x\\":{","c":["b"]},"d":{"b":1},"a":{}}')).toEqual(["a"]);
  expect(writtenTwice('{"a":[{"b":1},{"b":2}],"b":{"a":1}}')).toEqual([]);
});

it("names each file once in the manifest: a merge of two branches can write one twice, and the first one's patch is then lost", () => {
  expect(writtenTwice(readFileSync(join(__dirname, "manifest.json"), "utf8"))).toEqual([]);
});
