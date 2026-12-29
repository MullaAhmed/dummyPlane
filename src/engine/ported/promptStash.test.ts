/*
 * Cases ported from upstream v0.1.16, apps/web/src/promptStashStore.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it, vi } from "vitest";
import { readStash, STASH_LIMIT, stashMessage, takeStashed, type Stashed, type StashStorage } from "../promptStash";

function memory() {
  const values = new Map<string, string>();
  const storage: StashStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
  return storage;
}

const message = (id: string, extra: Partial<Stashed> = {}): Stashed => ({ id, at: 1, text: `half of ${id}`, files: [], ...extra });
const kept = (storage: StashStorage) => readStash(storage).map((entry) => entry.id);

describe("a half-written message put aside", () => {
  it("comes back whole, files included, the newest first in the list", () => {
    const storage = memory();
    const first = message("one", { text: "  indented\nsecond line", files: [{ name: "shot.png", uploadedId: "upload-1" }] });
    expect(stashMessage(storage, first)).toBe(true);
    expect(stashMessage(storage, message("two"))).toBe(true);
    expect(kept(storage)).toEqual(["two", "one"]);
    expect(takeStashed(storage, "one")).toEqual(first);
  });

  it("is taken back once, and the others stay", () => {
    const storage = memory();
    stashMessage(storage, message("one"));
    stashMessage(storage, message("two"));
    expect(takeStashed(storage, "one")?.id).toBe("one");
    expect(takeStashed(storage, "one")).toBeNull();
    expect(kept(storage)).toEqual(["two"]);
  });

  it("is said not to be kept when the storage will not take it, and nothing already aside is lost", () => {
    const storage = memory();
    stashMessage(storage, message("one"));
    const full: StashStorage = {
      ...storage,
      setItem: () => {
        throw new Error("quota exceeded");
      },
    };
    // False is what tells the field to keep its text.
    expect(stashMessage(full, message("two"))).toBe(false);
    expect(kept(storage)).toEqual(["one"]);
  });

  it("is not lost when another window puts one aside too", () => {
    const storage = memory();
    const thisWindow = { ...storage };
    const otherWindow = { ...storage };
    stashMessage(thisWindow, message("mine"));
    stashMessage(otherWindow, message("theirs"));
    stashMessage(thisWindow, message("mine-again"));
    expect(kept(otherWindow)).toEqual(["mine-again", "theirs", "mine"]);
  });

  it("is not said to be kept, nor written over the rest, when the storage cannot be read", () => {
    const setItem = vi.fn();
    const removeItem = vi.fn();
    const denied: StashStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem,
      removeItem,
    };
    expect(stashMessage(denied, message("one"))).toBe(false);
    expect(readStash(denied)).toEqual([]);
    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    // Stored text nobody can read any more is another matter: it must not close the stash for good.
    const storage = memory();
    const garbled: StashStorage = { ...storage, getItem: (key) => storage.getItem(key) ?? "{not json" };
    expect(readStash(garbled)).toEqual([]);
    expect(stashMessage(garbled, message("two"))).toBe(true);
    expect(kept(garbled)).toEqual(["two"]);
  });

  it("is refused by a full stash, which drops nothing to make room", () => {
    const storage = memory();
    for (let n = 0; n < STASH_LIMIT; n += 1) stashMessage(storage, message(`entry-${n}`));
    expect(stashMessage(storage, message("one-too-many"))).toBe(false);
    expect(readStash(storage)).toHaveLength(STASH_LIMIT);
    expect(kept(storage)).toContain("entry-0");
  });
});
