import { beforeEach, describe, expect, it, vi } from "vitest";
import { approve, startWithout, takeBack } from "./approve";
import { setupMessages } from "./setupMessages";
import { placeKey, useSetup } from "./setupStore";
import type { SetupWaiting, SetupWaits } from "./types";

const call = vi.hoisted(() => vi.fn());
vi.mock("@/ipc/invoke", () => ({ call }));

const waits = (id: string, over: Partial<SetupWaits> = {}): SetupWaits => ({
  id,
  what: "skill",
  name: id,
  runs: false,
  programs: ["claude"],
  path: `.claude/skills/${id}`,
  shown: null,
  fingerprint: `of ${id}`,
  held: null,
  change: "new",
  declined: false,
  files: [],
  ...over,
});
const waiting = (...list: SetupWaits[]): SetupWaiting => ({ waits: list, ask: list.length > 0, fault: false, subfolders: true });

beforeEach(() => {
  call.mockReset();
  useSetup.setState({ byPlace: {} });
});

describe("a decision of the user's", () => {
  it("sends each thing with the fingerprint it was shown with, and leaves out what cannot be compared", async () => {
    call.mockResolvedValue({ status: "done", saved: true, now: waiting() });
    await approve("p1", { folder: "C:/w", program: "codex" }, [waits("a"), waits("b", { fingerprint: null, held: { why: "tooBig", subject: "b" } })]);
    expect(call).toHaveBeenCalledExactlyOnceWith("library_approve", { projectId: "p1", folder: "C:/w", program: "codex", chosen: [{ id: "a", fingerprint: "of a" }] });
  });

  it("shows what is there after it, whatever an older read still answers", async () => {
    let late!: (value: SetupWaiting) => void;
    call.mockReturnValueOnce(new Promise((resolve) => (late = resolve)));
    const reading = useSetup.getState().load("p1");
    call.mockResolvedValueOnce({ status: "done", saved: true, now: waiting() });
    await useSetup.getState().decide(startWithout, "p1", {}, [waits("a")]);
    late(waiting(waits("a")));
    await reading;
    expect(useSetup.getState().byPlace[placeKey("p1")]).toEqual({ status: "ready", waiting: waiting() });
  });

  it("keeps the last list when a read fails", async () => {
    call.mockResolvedValueOnce(waiting(waits("a")));
    await useSetup.getState().load("p1");
    call.mockRejectedValueOnce(new Error("no"));
    await useSetup.getState().load("p1");
    expect(useSetup.getState().byPlace[placeKey("p1")]).toMatchObject({ status: "error", waiting: waiting(waits("a")) });
  });
});

describe("an approval taken back", () => {
  it("is taken back for the project, and every place of it read here is read again", async () => {
    call.mockResolvedValue(waiting());
    await useSetup.getState().load("p1");
    await useSetup.getState().load("p1", { folder: "C:/w" });
    await useSetup.getState().load("p2");
    call.mockReset().mockImplementation((command: string) => Promise.resolve(command === "library_take_back" ? 3 : waiting(waits("a"))));

    await expect(useSetup.getState().takeBack(takeBack, "p1")).resolves.toBe(3);

    expect(call.mock.calls[0]).toEqual(["library_take_back", { projectId: "p1" }]);
    await vi.waitFor(() => expect(useSetup.getState().byPlace[placeKey("p1", { folder: "C:/w" })]).toEqual({ status: "ready", waiting: waiting(waits("a")) }));
    expect(call.mock.calls.slice(1).map(([command, args]) => [command, args.projectId, args.folder])).toEqual([["library_waiting", "p1", null], ["library_waiting", "p1", "C:/w"]]);
  });
});

describe("its words", () => {
  it("say a looser mode as what it means", () => {
    expect(setupMessages.line(waits("x", { what: "mode", name: "bypassPermissions" }))).toBe("Agents here would no longer ask");
    expect(setupMessages.line(waits("x", { what: "hook", name: "SessionStart" }))).toBe("Hook SessionStart is new");
    expect(setupMessages.line(waits("review", { change: "changed" }))).toBe("Skill review changed");
    // What can keep the delete guard from being asked says so.
    for (const name of ["allowedHttpHookUrls", "httpHookAllowedEnvVars", "sandbox.network"]) {
      expect(setupMessages.line(waits("x", { what: "setting", name }))).toBe(`Setting ${name} is new. It can switch off dummyPlane's check before deletes`);
    }
    expect(setupMessages.line(waits("x", { what: "variable", name: "T3CODE_THREAD_ID" }))).toContain("check before deletes");
    expect(setupMessages.line(waits("x", { what: "variable", name: "HTTPS_PROXY" }))).toBe("Variable HTTPS_PROXY is new");
    expect(setupMessages.line(waits("x", { what: "setting", name: "sandbox" }))).toBe("Setting sandbox is new");
    expect(setupMessages.line(waits("x", { what: "code", name: "lab" }))).toBe("Add-on with code lab is new. It is code of this project that can answer dummyPlane's questions for you");
  });

  it("say where it came from with what git knows", () => {
    const commit = { hash: "4f1c2d", subject: "Add checks", author: "Robin" };
    expect(setupMessages.origin({ commit, uncommitted: 1 })).toBe('From commit 4f1c2d, "Add checks", by Robin. 1 file is not committed.');
    expect(setupMessages.origin({ commit: null, uncommitted: 2 })).toBe("2 files are not committed.");
    expect(setupMessages.origin({ commit: null, uncommitted: 0 })).toBe("");
  });
});
