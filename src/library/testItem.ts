import type { LibraryItem, LibraryKind } from "./types";

/** An item with nothing missing, for tests and stories. */
export const libraryItem = (kind: LibraryKind, key: string, over: Partial<LibraryItem> = {}): LibraryItem =>
  ({
    kind,
    key,
    id: `shared:${kind}:${key}`,
    name: key,
    description: "",
    path: kind === "skill" ? `.dummyplane/skills/${key}` : `.dummyplane/library/${kind}s/${key}.json`,
    fingerprint: "f".repeat(64),
    parts: [],
    with: [],
    missingItems: [],
    missingValues: [],
    needs: [],
    held: null,
    content: null,
    fileDigest: kind === "skill" ? null : "d".repeat(64),
    installed: null,
    approval: "approved",
    ...over,
  }) as LibraryItem;
