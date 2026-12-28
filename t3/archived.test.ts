import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ownWords } from "../src/engine/connection";

/* An archived chat in the page: found by its search, marked, and opened on its own conversation, never on an empty new chat. */

const { patches } = JSON.parse(readFileSync(join(__dirname, "manifest.json"), "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
const written = (file: string) => (patches[`apps/web/src/${file}`]?.edits ?? []).map(([, to]) => to).join("\n");
const slot = readFileSync(join(__dirname, "../src/t3-overrides/apps/web/src/components/chat/ChatBannerLane.tsx"), "utf8");

describe("an archived chat in the page", () => {
  it("opens on its conversation: only a deleted one is missing", () => {
    const [from, to] = patches["apps/web/src/threadRoutes.ts"].edits[0];
    expect(from).toContain("archivedAt !== null");
    expect(to).toContain("deletedAt !== null");
    expect(to).not.toMatch(/archivedAt !== null/);
  });

  it("is said to be archived over its conversation, with the way out, and its composer off", () => {
    expect(slot).toContain('data-dp-archived=""');
    expect(slot).toContain("?.projection.thread.archivedAt");
    expect(slot).toMatch(/threadEnvironment\.unarchive/);
    expect(slot).toMatch(/useComposerOff\([^)]*archived/);
  });

  it("is found by the list's search and by the palette, and marked in both", () => {
    expect(written("components/Sidebar.tsx")).toContain("useDpArchivedShells(isSearchingThreads)");
    expect(written("components/sidebar/SidebarThreadRow.tsx")).toContain("archivedWord");
    expect(written("components/CommandPaletteThreadItems.tsx")).toContain("useDpArchivedShells(");
    expect(written("components/CommandPaletteThreadItems.tsx")).toContain("archivedWord");
    // An import not gated is kept in the archive: no search shows it.
    expect(written("lib/archivedThreadsState.ts")).toContain('startsWith("import:")');
  });
});

describe("the engine's words of a chat", () => {
  it("never name it by its id", () => {
    const id = "0b9d6c1e-2f34-4c55-9a77-1d2e3f405162";
    expect(ownWords(`Thread ${id} is archived and cannot receive messages.`)).toBe("This chat is archived and cannot receive messages.");
    expect(ownWords(`Cannot stop thread ${id}: it is over`)).toBe("Cannot stop this chat: it is over");
    expect(ownWords("Thread titles are short. The thread is archived.")).toBe("Thread titles are short. The thread is archived.");
  });
});
