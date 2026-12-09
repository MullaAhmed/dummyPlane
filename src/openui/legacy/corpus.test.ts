import { describe, expect, it } from "vitest";
import { corpus, readTree } from "./corpus";

/**
 * What the parser reads of each old OpenUI program. The snapshots are the
 * baseline of the move to OpenUI's own kit: card A2 upgrades react-lang and
 * lang-core, and card C1's `toKit` reads these same programs. A snapshot that
 * changes is a finding to report, never to update (`vitest -u`): old stored
 * outputs must read as they did.
 */

describe("the corpus of old OpenUI programs", () => {
  it("holds forty programs or more, working ones and broken ones, each with its own name", () => {
    expect(corpus.length).toBeGreaterThanOrEqual(40);
    expect(new Set(corpus.map(([name]) => name)).size).toBe(corpus.length);
    expect(corpus.filter(([name]) => name.startsWith("broken-")).length).toBeGreaterThanOrEqual(10);
  });

  it("parses the examples of the old guide and the harness's outputs with no error and no stray statement", () => {
    for (const [name, text] of corpus.filter(([n]) => /^(gallery|guide-good|guide-syntax|harness)-/.test(n))) {
      const tree = readTree(text);
      expect(tree.root, name).toBeTruthy();
      expect(tree.meta.errors, name).toEqual([]);
      expect(tree.meta.unresolved, name).toEqual([]);
      expect(tree.meta.orphaned, name).toEqual([]);
    }
  });

  it.each(corpus)("reads %s as it always has", (_name, text) => {
    expect(readTree(text)).toMatchSnapshot();
  });
});
