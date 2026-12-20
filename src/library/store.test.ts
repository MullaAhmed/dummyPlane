import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLibrary } from "./store";
import { libraryItem } from "./testItem";
import type { LibraryItem, Notes } from "./types";

const { call, open, save } = vi.hoisted(() => ({ call: vi.fn(), open: vi.fn(), save: vi.fn() }));
vi.mock("@/ipc/invoke", () => ({ call }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open, save }));

const notes: Notes = { leftOut: [], refused: [], warned: [], needs: [] };
const own = { kind: "preset" as const, key: "a", content: {} };
const sent = (command: string) => call.mock.calls.filter(([name]) => name === command).map(([, args]) => args);

/** Answers by command; a list is one item unless said. */
const answer = (by: Record<string, unknown>) => call.mockImplementation((name: string) => Promise.resolve(name in by ? by[name] : [libraryItem("preset", "a")]));

beforeEach(() => {
  call.mockReset();
  open.mockReset();
  save.mockReset();
  useLibrary.setState({ byProject: {} });
});

describe("the Library's store", () => {
  it("keeps the last list while it reads, and when a read fails", async () => {
    answer({});
    await useLibrary.getState().load("p");
    const items = useLibrary.getState().byProject.p.items;
    expect(items).toHaveLength(1);
    call.mockRejectedValue(new Error("gone"));
    const again = useLibrary.getState().load("p");
    expect(useLibrary.getState().byProject.p).toEqual({ status: "loading", items });
    await again;
    expect(useLibrary.getState().byProject.p).toMatchObject({ status: "error", items });
  });

  it("drops the answer of a read that a later one replaced", async () => {
    const answers: ((items: LibraryItem[]) => void)[] = [];
    call.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const first = useLibrary.getState().load("p");
    const second = useLibrary.getState().load("p");
    answers[1]([libraryItem("skill", "new")]);
    answers[0]([libraryItem("skill", "old")]);
    await Promise.all([first, second]);
    expect(useLibrary.getState().byProject.p.items?.map((item) => item.key)).toEqual(["new"]);
  });

  it("shares over the very file the user saw, and reads the list again unless nothing was written", async () => {
    answer({ library_share: { status: "conflict", item: null } });
    await useLibrary.getState().share("p", own, null);
    await useLibrary.getState().share("p", own, libraryItem("preset", "a", { fileDigest: "seen" }));
    expect(sent("library_share").map((args) => args.expected)).toEqual([null, "seen"]);
    expect(sent("library_list")).toHaveLength(2);
    answer({ library_share: { status: "refused", notes } });
    expect((await useLibrary.getState().share("p", own, null)).status).toBe("refused");
    expect(sent("library_list")).toHaveLength(2);
  });

  it("takes out only a file that was read, never a skill's folder", async () => {
    answer({ library_unshare: true });
    expect(await useLibrary.getState().unshare("p", libraryItem("skill", "a"))).toBe(false);
    expect(call).not.toHaveBeenCalled();
    expect(await useLibrary.getState().unshare("p", libraryItem("preset", "a", { fileDigest: "seen" }))).toBe(true);
    expect(sent("library_unshare")).toEqual([{ projectId: "p", kind: "preset", key: "a", expected: "seen" }]);
  });

  it("writes an export only where the user said", async () => {
    answer({ library_export: { items: [], notes, size: 2 } });
    const chosen = { shared: [{ kind: "preset" as const, key: "a" }], own: [] };
    save.mockResolvedValueOnce(null);
    expect(await useLibrary.getState().exportTo("p", chosen, "Team")).toBeNull();
    expect(call).not.toHaveBeenCalled();
    save.mockResolvedValueOnce("D:/out/Team.json");
    await useLibrary.getState().exportTo("p", chosen, "Team");
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ defaultPath: "Team.json" }));
    expect(sent("library_export")).toEqual([{ projectId: "p", chosen, path: "D:/out/Team.json" }]);
  });

  it("brings in what was chosen of the very export that was shown, and reads the Library again", async () => {
    open.mockResolvedValueOnce(null);
    expect(await useLibrary.getState().pickImport("p")).toBeNull();
    expect(call).not.toHaveBeenCalled();
    const arriving = { kind: "skill" as const, key: "a", name: "A", description: "", files: ["SKILL.md"], held: null, there: "nothing" as const };
    answer({ library_import_look: { digest: "d1", items: [arriving] }, library_import: { written: [{ kind: "skill", key: "a" }], kept: [], failed: [] }, library_list: [] });
    open.mockResolvedValueOnce("D:/in/Team.json");
    const shown = (await useLibrary.getState().pickImport("p"))!;
    expect(shown.items[0].there).toBe("nothing");
    const chosen = [{ kind: "skill" as const, key: "a" }];
    expect((await useLibrary.getState().importFrom("p", shown, chosen)).written).toEqual(chosen);
    expect(sent("library_import")).toEqual([{ projectId: "p", path: "D:/in/Team.json", digest: "d1", chosen }]);
    expect(sent("library_list")).toHaveLength(1);
  });
});
