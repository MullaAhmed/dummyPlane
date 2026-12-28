// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { accountsStore } from "@/accounts/store";
import { agentPresetsStore } from "@/agentPresets/store";
import { answerConfirm } from "@/components/confirm";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { fleetTypesStore } from "@/fleetTypes/store";
import { errorToasts } from "@/lib/errorToast.testkit";
import { showWhatWaits } from "@/nodes/without/waitingAsked";
import { usePlugins } from "@/plugins/pluginsStore";
import { openLibrary } from "@/libraryPage/libraryPageStore";
import { takeSkillsIntent } from "@/skills/skillsIntentStore";
import { projectsStore } from "@/store/projects";
import { setAnswerHold } from "@/lib/answerHold";
import { approve, startWithout, takeBack } from "./approve";
import LibrarySection from "./LibrarySection";
import { SetupActs } from "./setup/acts";
import { useSetup } from "./setupStore";
import { useLibrary } from "./store";
import { libraryItem } from "./testItem";
import type { Arriving, Brought, Copied, ExportPreview, FolderWaits, LibraryItem, Notes, SetupText, SetupWaiting, SetupWaits, ShareOutcome } from "./types";

// What a press does, not when it counts: that is unreadAnswers.test.tsx's.
setAnswerHold(0);

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("./setup/holds", () => ({ STARTS_HOLD_BACK: true }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock("@/libraryPage/libraryPageStore", async (real) => ({ ...(await real<typeof import("@/libraryPage/libraryPageStore")>()), openLibrary: vi.fn() }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), warning: vi.fn(), error: vi.fn(), custom: vi.fn(), dismiss: vi.fn() }) }));
const { open, save } = await import("@tauri-apps/plugin-dialog");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const notes = (more: Partial<Notes> = {}): Notes => ({ leftOut: [], refused: [], warned: [], needs: [], ...more });
const note = (what: Notes["refused"][number]["what"], place: string) => ({ what, place, item: { kind: "preset" as const, key: "mine" } });

/** What Rust answers, by command; a test changes what it needs. */
let library: LibraryItem[] | Error;
let preview: { text: string | null; notes: Notes };
let outcome: ShareOutcome;
let removed: boolean;
let exported: ExportPreview;
let waiting: SetupWaiting;
/** What waits in another folder than the project's own, by folder; the folders listed; the approvals that can be taken back. */
let elsewhere: Record<string, SetupWaiting>;
let folders: FolderWaits[];
let approved: number;
let copied: Copied | null;
let arriving: Arriving[] | Error;
let brought: Brought;
let texts: SetupText[];
let decided: unknown;
let calls: [string, Record<string, unknown>][];
let host: HTMLDivElement;
let root: Root;

const HELD = libraryItem("preset", "broken", { name: "Broken", held: { why: "format", subject: "instructions" }, fingerprint: null });
const SHORT = libraryItem("preset", "short", {
  name: "Short",
  description: "Reviews a change",
  missingValues: [{ server: "docs", name: "TOKEN" }],
  needs: [
    { kind: "skill", name: "review", here: false },
    { kind: "plugin", name: "kit", here: true },
    { kind: "mcpServer", name: "search", here: null },
  ],
});
const SKILL = libraryItem("skill", "lint", { name: "Lint", description: "Run the linter", content: "## Steps\n<b>not markup</b>" });
const FLEET = libraryItem("fleet", "audit", {
  name: "Audit",
  with: [
    { kind: "preset", key: "short", name: "Short" },
    { kind: "skill", key: "gone", name: "Gone" },
  ],
  parts: [{ what: "item", name: "Audit", path: ".dummyplane/library/fleets/audit.json", digest: "", files: [] }],
});

const waits = (id: string, over: Partial<SetupWaits> = {}): SetupWaits => ({ id, what: "skill", name: id, runs: false, programs: ["claude"], path: `.claude/skills/${id}`, shown: null, fingerprint: `of ${id}`, held: null, change: "new", declined: false, files: [], ...over });
const waitingFor = (...list: SetupWaits[]): SetupWaiting => ({ waits: list, ask: list.length > 0, fault: false, subfolders: true });

beforeEach(() => {
  library = [SKILL, SHORT, HELD, FLEET];
  preview = { text: '{\n  "name": "Mine"\n}\n', notes: notes() };
  outcome = { status: "saved", item: libraryItem("preset", "mine", { name: "Mine" }), notes: notes() };
  removed = true;
  waiting = waitingFor();
  elsewhere = {};
  folders = [];
  approved = 0;
  copied = null;
  arriving = [];
  brought = { written: [], kept: [], failed: [] };
  texts = [];
  decided = { status: "done", saved: true, now: waitingFor() };
  exported = { items: [{ kind: "preset", key: "short" }], notes: notes(), size: 2048 };
  calls = [];
  vi.mocked(save).mockReset();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.warning).mockClear();
  vi.mocked(open).mockReset();
  mockWindows("main");
  mockIPC((cmd, args) => {
    calls.push([cmd, args as Record<string, unknown>]);
    if (cmd === "library_list") {
      if (library instanceof Error) throw library;
      return library;
    }
    if (cmd === "library_share_preview") return preview;
    if (cmd === "library_share") return outcome;
    if (cmd === "library_unshare") return removed;
    if (cmd === "library_waiting") {
      const { folder } = args as { folder: string | null };
      return folder === null ? waiting : (elsewhere[folder] ?? waitingFor());
    }
    if (cmd === "library_waiting_folders") return folders;
    if (cmd === "library_approved") return approved;
    if (cmd === "library_take_back") return approved;
    if (cmd === "library_copy") return copied;
    if (cmd === "library_import_look") {
      if (arriving instanceof Error) throw arriving;
      return { digest: "d1", items: arriving };
    }
    if (cmd === "library_import") return brought;
    if (cmd === "library_texts") return texts;
    if (cmd === "library_origin") return { commit: null, uncommitted: 0 };
    if (cmd === "library_approve") return decided;
    if (cmd === "library_export_preview" || cmd === "library_export") return exported;
    if (cmd === "plugins_list") return { plugins: [], marketplaces: [] };
    if (cmd === "accounts_list") return { profiles: [], active: null };
    return null;
  });
  useLibrary.setState({ byProject: {} });
  useSetup.setState({ byPlace: {} });
  accountsStore.setState({ profiles: [], active: null, loaded: true });
  projectsStore.setState({ view: "project", activeId: "p1", projects: [{ id: "p1", name: "Example", path: "C:/example" }] as never });
  agentPresetsStore.setState({
    byProject: { p1: { presets: [{ id: "a1", name: "Mine", agent: "claude", model: null, effort: null, permission: null, skills: [], plugins: [], mcpServers: [], subagents: [], carriedMcpServers: [], instructions: "" }], defaultId: null, subagentDefaultId: null } },
    status: { p1: "ready" },
  });
  fleetTypesStore.setState({ byProject: { p1: { types: [] } }, status: { p1: "ready" } });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  clearMocks();
});

const tick = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const wait = (ms: number) => act(async () => new Promise<void>((resolve) => setTimeout(resolve, ms)));
async function render(acts: SetupActs | null = { approve, startWithout, takeBack }) {
  await act(async () =>
    root.render(
      <TooltipProvider>
        <SetupActs value={acts}>
          <LibrarySection />
        </SetupActs>
        <ConfirmDialog />
      </TooltipProvider>,
    ),
  );
  await tick();
}
const all = <T extends HTMLElement = HTMLElement>(selector: string) => [...document.querySelectorAll<T>(selector)];
const one = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const press = async (selector: string) => {
  await act(async () => one(selector)!.click());
  await tick();
};
const key = async (element: Element, name: string) => {
  await act(async () => void element.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));
  await tick();
};
const button = (text: string) => all<HTMLButtonElement>("button").find((b) => b.textContent === text)!;
/** Opens "Share one of yours", then its presets. */
async function shareMine() {
  await key(one("[data-library-share]")!, "Enter");
  await key(one('[data-share-kind="preset"]')!, "ArrowRight");
  await wait(20);
  await press('[data-share-mine="own:preset:a1"]');
}
const commands = (name: string) => calls.filter(([cmd]) => cmd === name).map(([, args]) => args);

it("lists the items by kind with their count, each with its one line, and opens the first", async () => {
  await render();
  expect(all("[data-kit-group] h4").map((h) => h.textContent)).toEqual(["Skills1", "Presets2", "Fleet types1"]);
  expect(all("[data-library-row]").map((row) => [row.dataset.libraryRow, row.querySelector("[data-row-summary]")?.textContent])).toEqual([
    ["shared:skill:lint", "Run the linter"],
    ["shared:preset:short", "Something is missing"],
    ["shared:preset:broken", "Cannot be checked"],
    ["shared:fleet:audit", "Fleet type"],
  ]);
  expect(one("[data-library-item]")!.dataset.libraryItem).toBe("shared:skill:lint");
});

it("shows a skill's text as text, sends it to Skills, and says nothing of use", async () => {
  await render();
  const page = one("[data-library-item]")!;
  expect(page.querySelector("pre")!.textContent).toBe("## Steps\n<b>not markup</b>");
  expect(page.querySelector("pre b")).toBeNull();
  expect(page.textContent).not.toContain("cannot be used yet");
  expect(page.querySelector("[data-take-out]")).toBeNull();
  await press("[data-open-skills]");
  expect(openLibrary).toHaveBeenCalledWith("skills");
  // On the skill it was asked from, not the first of the list.
  expect(takeSkillsIntent()).toMatchObject({ kind: "show", source: "dummyplane", name: "lint" });
});

it("says in the Share menu how a skill is shared, as it has no row there", async () => {
  await render();
  await key(one("[data-library-share]")!, "Enter");
  expect(document.querySelector("[data-library-skills-share]")?.textContent).toBe("Skills are shared once their file is committed");
});

it("says of a preset what is missing, what each PC needs with a shape and a word, and once that it cannot be used", async () => {
  await render();
  await press('[data-library-row="shared:preset:short"]');
  const page = one("[data-library-item]")!;
  expect(page.textContent).toContain("Add it to yours, and agents can start from it");
  expect(page.querySelector('[data-said="missing"]')!.textContent).toContain("The MCP server docs needs a value for TOKEN");
  expect(page.querySelector('[data-said="missing"]')!.textContent).toContain("The skill review is not on this PC");
  expect(all("[data-need]").map((row) => [row.dataset.need, row.querySelector("svg") !== null, row.lastElementChild!.textContent])).toEqual([
    ["missing", true, "Not on this PC"],
    ["here", true, "On this PC"],
    ["unknown", true, "Not known"],
  ]);
  expect(page.textContent).not.toMatch(/ready to use|approve now|Use\b/i);
});

it.each([
  ["link", "notes.md", "notes.md is a link, or leads out of the project"],
  ["nestedGit", "tools", "tools holds a git repository of its own"],
  ["tooBig", "data.bin", "data.bin is too big to check"],
  ["unreadable", "SKILL.md", "SKILL.md cannot be read"],
  ["format", "instructions", "Its file is not valid: instructions"],
  ["newer", "", "It was made with a newer dummyPlane. Update dummyPlane to use it."],
  ["missingItem", "reviewer", "It needs the preset reviewer, which is not in the Library"],
  ["folder", "D:/work", "It would open the folder D:/work of this PC to its agents"],
] as const)("says once why an item held for %s cannot be checked, and nothing of what is missing", async (why, subject, words) => {
  library = [libraryItem("preset", "broken", { held: { why, subject }, fingerprint: null, missingItems: [] })];
  await render();
  const page = one("[data-library-item]")!;
  expect(one('[data-said="held"]')!.textContent).toBe(`Cannot be checked${words}`);
  expect(page.textContent!.split(words)).toHaveLength(2);
  expect(one('[data-said="missing"]')).toBeNull();
});

it("goes to what an item names, where it is shared", async () => {
  await render();
  await press('[data-library-row="shared:fleet:audit"]');
  expect(one("[data-named-missing]")!.textContent).toContain("Gone");
  await press('[data-named="shared:preset:short"]');
  expect(one("[data-library-item]")!.dataset.libraryItem).toBe("shared:preset:short");
});

it("takes one out after a question that names its file, and says when it changed meanwhile", async () => {
  await render();
  await press('[data-library-row="shared:preset:short"]');
  await press("[data-take-out]");
  expect(document.body.textContent).toContain(".dummyplane/library/presets/short.json is deleted");
  await act(async () => button("Cancel").click());
  await tick();
  expect(commands("library_unshare")).toHaveLength(0);
  removed = false;
  await press("[data-take-out]");
  await act(async () => one<HTMLButtonElement>("[role=alertdialog] button:last-of-type, [role=dialog] button:last-of-type")!.click());
  await tick();
  expect(commands("library_unshare")).toEqual([{ projectId: "p1", kind: "preset", key: "short", expected: "d".repeat(64) }]);
  expect(errorToasts(vi.mocked(toast.error)).map((shown) => shown.title)).toEqual(["Still shared: this item changed in the project's files. Look at it again first."]);
});

it("shares one of yours after showing what would be written", async () => {
  preview = { text: "{}", notes: notes({ leftOut: [note("value", "server docs, TOKEN")], warned: [note("localPath", "instructions")], needs: [note("outside", "skill review")] }) };
  await render();
  await shareMine();
  const dialog = one("[data-share-dialog]")!;
  expect(dialog.textContent).toContain("Left out, for each person to fill in: server docs, TOKEN");
  expect(dialog.textContent).toContain("It names a folder of this PC: instructions");
  expect(dialog.textContent).toContain("Each person needs their own: skill review");
  expect(dialog.querySelector("pre")!.textContent).toBe("{}");
  expect(commands("library_share")).toHaveLength(0);
  await press("[data-confirm-share]");
  expect(commands("library_share")).toMatchObject([{ projectId: "p1", own: { kind: "preset", key: "mine" }, expected: null }]);
  expect(toast.success).toHaveBeenCalledWith("Mine is shared in this project", { description: "Others get it once its file is committed" });
  expect(one("[data-share-dialog]")).toBeNull();
});

it("has no Share button for what Rust refuses, before the write or at it", async () => {
  preview = { text: "{}", notes: notes({ refused: [note("secret", "instructions")] }) };
  await render();
  await shareMine();
  expect(one("[data-share-dialog]")!.textContent).toContain("Nothing was written");
  expect(one("[data-share-dialog]")!.textContent).toContain("It looks like it holds a key or a password: instructions");
  expect(one("[data-confirm-share]")).toBeNull();
  await act(async () => button("Cancel").click());
  await tick();
  // Let through by the preview, refused by the write.
  preview = { text: "{}", notes: notes() };
  outcome = { status: "refused", notes: notes({ refused: [note("unread", "a.json")] }) };
  await shareMine();
  await press("[data-confirm-share]");
  expect(one('[data-notes="refused"]')!.textContent).toContain("It is missing, or cannot be checked: a.json");
  expect(one("[data-confirm-share]")).toBeNull();
  expect(toast.success).not.toHaveBeenCalled();
});

it("replaces only the file the person was shown, and on a conflict shows what is there now", async () => {
  library = [libraryItem("preset", "mine", { name: "Mine shared" }), SKILL];
  outcome = { status: "conflict", item: null };
  await render();
  await shareMine();
  expect(one("[data-share-dialog]")!.textContent).toContain("This replaces the shared copy");
  await press("[data-confirm-share]");
  expect(commands("library_share")[0]).toMatchObject({ expected: "d".repeat(64) });
  expect(one("[data-share-dialog]")!.textContent).toContain("This item changed in the project's files");
  await press("[data-look-again]");
  expect(one("[data-share-dialog]")).toBeNull();
  expect(one("[data-library-item]")!.dataset.libraryItem).toBe("shared:preset:mine");
});

it("exports what is ticked: nothing to press before it is previewed, nothing said of a closed save dialog", async () => {
  await render();
  await press("[data-library-export]");
  const confirm = () => one<HTMLButtonElement>("[data-confirm-export]")!;
  expect(confirm().disabled).toBe(true);
  expect(one("[data-export-preview]")!.textContent).toBe("Tick what goes in the file");
  await press('[data-tick="shared:fleet:audit"]');
  expect(confirm().disabled).toBe(true);
  await wait(300);
  expect(commands("library_export_preview")).toEqual([{ projectId: "p1", chosen: { shared: [{ kind: "fleet", key: "audit" }], own: [] } }]);
  // What the answer holds beyond what was ticked.
  expect(one('[data-notes="along"]')!.textContent).toBe("Goes along with themPreset Short");
  expect(one("[data-export-preview]")!.textContent).toContain("About 2 KB");
  vi.mocked(save).mockResolvedValue(null);
  await press("[data-confirm-export]");
  expect(commands("library_export")).toHaveLength(0);
  expect(toast.success).not.toHaveBeenCalled();
  expect(one("[data-export-dialog]")).not.toBeNull();
  vi.mocked(save).mockResolvedValue("D:/out.json");
  await press("[data-confirm-export]");
  expect(toast.success).toHaveBeenCalledWith("1 item exported");
  expect(one("[data-export-dialog]")).toBeNull();
});

it("keeps the preview of what is ticked now when an older one answers late", async () => {
  const answers: ((preview: ExportPreview) => void)[] = [];
  const answered = exported;
  mockIPC((cmd) => {
    if (cmd === "library_list") return library;
    if (cmd === "library_export_preview") return new Promise<ExportPreview>((resolve) => answers.push(resolve));
    if (cmd === "plugins_list") return { plugins: [], marketplaces: [] };
    return null;
  });
  await render();
  await press("[data-library-export]");
  await press('[data-tick="shared:skill:lint"]');
  await wait(300);
  await press('[data-tick="shared:preset:short"]');
  await wait(300);
  expect(answers).toHaveLength(2);
  await act(async () => answers[1]({ ...answered, size: 4096 }));
  await act(async () => answers[0]({ ...answered, size: 1024 }));
  await tick();
  expect(one("[data-export-preview]")!.textContent).toContain("About 4 KB");
  expect(one<HTMLButtonElement>("[data-confirm-export]")!.disabled).toBe(false);
});

it("says why an export is refused, in the preview or at the write, and writes nothing", async () => {
  await render();
  await press("[data-library-export]");
  await press('[data-tick="own:preset:a1"]');
  await wait(300);
  vi.mocked(save).mockResolvedValue("D:/out.json");
  exported = { items: [], notes: notes({ refused: [note("secret", "instructions")] }), size: null };
  await press("[data-confirm-export]");
  expect(one('[data-notes="refused"]')!.textContent).toContain("It looks like it holds a key or a password");
  expect(one<HTMLButtonElement>("[data-confirm-export]")!.disabled).toBe(true);
  expect(toast.success).not.toHaveBeenCalled();
});

it("says so when nothing is shared, with the way to share the first", async () => {
  library = [];
  await render();
  expect(one("[data-library-empty]")!.textContent).toContain("Nothing is shared in this project yet");
  expect(one("[data-library-empty] [data-library-share]")).not.toBeNull();
});

it("says it could not read, offers to try again, and keeps the last list when a later read fails", async () => {
  library = new Error("gone");
  await render();
  expect(one("[data-problem]")!.textContent).toContain("Could not read the Library");
  library = [SKILL];
  await act(async () => button("Try again").click());
  await tick();
  expect(all("[data-library-row]")).toHaveLength(1);
  library = new Error("gone");
  await act(async () => void window.dispatchEvent(new Event("focus")));
  await tick();
  expect(all("[data-library-row]")).toHaveLength(1);
  expect(one("[data-problem]")).not.toBeNull();
});

it("reads again when the window is back, and asks nothing with no project open", async () => {
  await render();
  calls = [];
  // Back within moments of the last read: nothing is asked, each read has git look at every folder.
  await act(async () => void window.dispatchEvent(new Event("focus")));
  await tick();
  expect(commands("library_waiting_folders")).toHaveLength(0);
  await back();
  expect(commands("library_list").length).toBeGreaterThanOrEqual(1);
  expect(commands("library_waiting_folders")).toHaveLength(1);
  await act(async () => projectsStore.setState({ view: "home", activeId: null }));
  await tick();
  expect(one("[data-library-no-project]")!.textContent).toContain("Open a project");
});

const approvals = () => calls.filter(([cmd]) => cmd === "library_approve").map(([, args]) => args);
/** The window is back after a while: a read waits for the last one to be old. */
const back = async () => {
  const now = Date.now();
  const later = vi.spyOn(Date, "now").mockReturnValue(now + 31_000);
  try {
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await tick();
  } finally {
    later.mockRestore();
  }
};

describe("adding a shared preset to one's own", () => {
  const CONTENT = {
    id: "shared:preset:short", name: "Short", agent: "claude" as const, model: "opus", effort: null, permission: "work" as const, skills: ["review"], plugins: ["kit@market"], mcpServers: ["search", "claude-in-chrome"], subagents: [],
    carriedMcpServers: [{ name: "docs", command: "npx", args: ["docs-mcp", "--all\u202e"], env: { TOKEN: "", NODE_OPTIONS: "--require ./x.js" } }], instructions: "<b>Read</b> it all.",
  };
  const mine = () => agentPresetsStore.getState().list("p1").map(({ name }) => name);
  const open_ = async (item = SHORT) => {
    await press(`[data-library-row="${item.id}"]`);
    await press("[data-add-to-mine]");
  };
  beforeEach(() => {
    library = [SHORT, SKILL, HELD, libraryItem("preset", "new", { name: "New", approval: "waiting" }), libraryItem("plugin", "kit", { name: "Kit" })];
    copied = { presets: [{ key: "short", content: CONTENT as never, missingValues: [{ server: "docs", name: "TOKEN" }] }], fleet: null };
  });

  it("is offered for an approved preset or fleet type alone", async () => {
    await render();
    for (const [row, there] of [["shared:preset:short", true], ["shared:preset:new", false], ["shared:preset:broken", false], ["shared:skill:lint", false], ["shared:plugin:kit", false]] as const) {
      await press(`[data-library-row="${row}"]`);
      expect(one("[data-add-to-mine]") !== null, row).toBe(there);
    }
  });

  it("shows all it gives first, in full and as text, and saves nothing until the person says yes", async () => {
    await render();
    await open_();
    const dialog = one("[data-add-dialog]")!;
    const given = (what: string) => dialog.querySelector(`[data-gives="${what}"]`)!.textContent;
    expect(given("permission")).toContain("Edit and runCommands run unasked; network and accounts open");
    expect(given("chrome")).toContain("It works in your own Chrome, with your sign-ins");
    expect(given("carried")).toContain("npx docs-mcp --all⟨U+202E⟩");
    expect(given("carried")).toContain("NODE_OPTIONS=--require ./x.js");
    expect(given("carried")).toContain("TOKEN: left out, for you to fill in");
    expect(given("Plugins")).toContain("kit@market");
    expect(given("model")).toContain("opus");
    expect(given("instructions")).toContain("<b>Read</b> it all.");
    expect(mine()).toEqual(["Mine"]);
    await press("[data-confirm-add]");
    expect(mine()).toEqual(["Mine", "Short"]);
    expect(one("[data-add-dialog]")).toBeNull();
    expect(toast.success).toHaveBeenCalledWith("Short is one of yours now", { description: "Its author left out TOKEN (docs). Fill it in before you use it." });
    expect(openLibrary).toHaveBeenCalled();
  });

  it("says the other name it gets, and opens the one the person has already in place of a second", async () => {
    await agentPresetsStore.getState().create("p1", { name: "Short", instructions: "Another." });
    await render();
    await open_();
    expect(one("[data-add-dialog]")!.textContent).toContain("You have another Short, so this one is called Short (2)");
    await press("[data-confirm-add]");
    expect(mine()).toEqual(["Mine", "Short", "Short (2)"]);
    agentPresetsStore.setState((s) => ({ byProject: { p1: { ...s.byProject.p1, presets: [{ ...CONTENT, id: "own" }] as never } } }));
    await press("[data-add-to-mine]");
    expect(one("[data-confirm-add]")).toBeNull();
    await press("[data-open-mine]");
    expect(mine()).toEqual(["Short"]);
  });

  it("shows every preset a fleet type brings, and says when its roles name none", async () => {
    library = [FLEET, SHORT];
    const role = (name: string, presetId: string | null) => ({ name, description: "", presetId, level: null, maxAtOnce: null, isolation: "own" as const });
    const type = (...roles: ReturnType<typeof role>[]) => ({ id: "shared:fleet:audit", name: "Audit", description: "", playbook: "", roles, phases: [], switches: { budgets: "enforced", planApproval: "phase" }, maxActive: null, reportsFolder: "", scratchFolder: "", templateId: null });
    copied = { presets: copied!.presets, fleet: type(role("Critic", "shared:preset:short"), role("Free", null)) as never };
    await render();
    await press('[data-library-row="shared:fleet:audit"]');
    await press("[data-add-to-mine]");
    expect(one("[data-add-dialog]")!.textContent).toContain("Add Audit to yours");
    expect(one('[data-adds="short"]')!.textContent).toContain("Its preset Short");
    expect(one('[data-adds="short"] [data-gives="carried"]')!.textContent).toContain("npx docs-mcp");
    await press("[data-confirm-add]");
    expect(mine()).toEqual(["Mine", "Short"]);
    expect(fleetTypesStore.getState().list("p1").map(({ name, roles }) => [name, roles.map(({ presetId }) => presetId !== null)])).toEqual([["Audit", [true, false]]]);
    copied = { presets: [], fleet: type(role("Free", null)) as never };
    await press("[data-add-to-mine]");
    expect(one("[data-add-dialog]")!.textContent).toContain("You have another Audit, so this one is called Audit (2)");
    expect(one("[data-add-dialog]")!.textContent).toContain("Its roles name no preset, so its agents start as you set them up");
  });

  it("adds nothing when that version is gone by then: said, and the Library read again", async () => {
    copied = null;
    await render();
    const reads = commands("library_list").length;
    await open_();
    expect(one("[data-add-dialog]")).toBeNull();
    expect(toast.warning).toHaveBeenCalledWith("Something changed in the project's files. Look at it again before you add it.");
    expect(commands("library_list").length).toBe(reads + 1);
  });
});

describe("bringing an export in", () => {
  const item = (key: string, over: Partial<Arriving> = {}): Arriving => ({ kind: "skill", key, name: key, description: "", files: ["SKILL.md"], held: null, there: "nothing", ...over });

  it("shows what the file holds, why some of it stays out, and brings in what is ticked; its page opens for the approval", async () => {
    arriving = [item("lint"), item("docs"), item("same", { there: "same" }), item("other", { there: "other" }), item("odd", { held: { why: "link", subject: "SKILL.md" } })];
    vi.mocked(open).mockResolvedValue("D:/in/team.json" as never);
    await render();
    await press("[data-library-import]");
    const dialog = one("[data-import-dialog]")!;
    expect(dialog.textContent).toContain("Nothing of it is used until you approve it");
    expect(dialog.textContent).toContain("D:/in/team.json");
    const text = (key: string) => one(`[data-arriving="shared:skill:${key}"]`)!.textContent;
    expect(text("same")).toContain("Here already, the very same");
    expect(text("other")).toContain("Another of this name is here, and stays");
    expect(text("odd")).toContain("SKILL.md is a link");
    expect(commands("library_import")).toEqual([]);
    await press('[data-arriving="shared:skill:docs"] button');
    brought = { written: [{ kind: "skill", key: "lint" }], kept: [], failed: [] };
    await press("[data-confirm-import]");
    expect(commands("library_import")).toEqual([{ projectId: "p1", path: "D:/in/team.json", digest: "d1", chosen: [{ kind: "skill", key: "lint" }] }]);
    expect(toast.success).toHaveBeenCalledWith("1 item brought in", { description: "Nothing of it is used until you approve it" });
    expect(one("[data-import-dialog]")).toBeNull();
    expect(one("[data-library-item]")!.dataset.libraryItem).toBe("shared:skill:lint");
  });

  it("says what did not come after all, and nothing of a closed file dialog", async () => {
    vi.mocked(open).mockResolvedValueOnce(null);
    await render();
    await press("[data-library-import]");
    expect(one("[data-import-dialog]")).toBeNull();
    arriving = [item("lint")];
    vi.mocked(open).mockResolvedValue("D:/in/team.json" as never);
    await press("[data-library-import]");
    brought = { written: [], kept: [{ kind: "skill", key: "lint" }], failed: [] };
    await press("[data-confirm-import]");
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.warning).toHaveBeenCalledWith("1 item not brought in", { description: "lint: another of this name is here by now" });
  });

  it("is there with nothing shared, and says when a file is no export", async () => {
    library = [];
    arriving = new Error("not an export");
    vi.mocked(open).mockResolvedValue("D:/in/notes.json" as never);
    await render();
    expect(one("[data-library-empty]")).not.toBeNull();
    await press("[data-library-import]");
    expect(one("[data-import-dialog]")).toBeNull();
    expect(errorToasts(vi.mocked(toast.error)).at(-1)?.title).toBe("Could not read this file as an export");
  });
});

describe("what waits for the person", () => {
  it("is the first row, with its count, and the page that opens; approving sends what it showed", async () => {
    waiting = waitingFor(waits("lint", { what: "hook", runs: true, shown: "node lint.mjs" }), waits("review", { declined: true }));
    await render();
    expect(one("[data-waiting-row]")!.textContent).toContain("2");
    const page = one("[data-library-waiting]")!;
    expect(page.textContent).toContain("node lint.mjs");
    expect(page.textContent).toContain("You started without this version");
    await press("[data-library-waiting] [data-approve]");
    expect(approvals()).toEqual([{ projectId: "p1", folder: null, program: null, chosen: [{ id: "lint", fingerprint: "of lint" }, { id: "review", fingerprint: "of review" }] }]);
    expect(one("[data-waiting-row]")).toBeNull();
    expect(one("[data-library-item]")!.dataset.libraryItem).toBe("shared:skill:lint");
  });

  it("shows with nothing shared, and leaves the list as it was when nothing waits", async () => {
    library = [];
    waiting = waitingFor(waits("review"));
    await render();
    expect(one("[data-library-waiting]")).not.toBeNull();
    expect(one("[data-library-empty]")).toBeNull();
  });

  it("says so when another version takes the place of the one that was read", async () => {
    waiting = waitingFor(waits("review"));
    await render();
    await back();
    expect(one("[data-changed-under]")).toBeNull();
    waiting = waitingFor(waits("review", { fingerprint: "other" }));
    await back();
    expect(one("[data-changed-under]")).not.toBeNull();
  });

  it("has no button where the app's root gives nothing that approves", async () => {
    waiting = waitingFor(waits("review"));
    await render(null);
    expect(one("[data-library-waiting]")).not.toBeNull();
    expect(one("[data-approve]")).toBeNull();
  });
});

describe("the approval of an item", () => {
  const PENDING = libraryItem("skill", "lint", { name: "Lint", content: "Run it", approval: "changed", fingerprint: "now" });

  it("says when agents have it, beside the press and after it: one at work does not at once", async () => {
    waiting = waitingFor(waits("lint"));
    await render();
    const later = "Chats have it from their next message, terminals from their next start";
    expect(one("[data-library-waiting]")!.textContent).toContain(later);
    await press("[data-library-waiting] [data-approve]");
    expect(toast.success).toHaveBeenCalledWith("1 thing approved", { description: later });
  });

  it("is shown when an agent's line asks for it, read anew, over an item that was open", async () => {
    waiting = waitingFor(waits("lint"));
    await render();
    await press('[data-library-row="shared:skill:lint"]');
    expect(one("[data-library-waiting]")).toBeNull();
    const reads = calls.filter(([cmd]) => cmd === "library_waiting").length;
    // The project's own folder, however it is written.
    await act(async () => showWhatWaits("c:\\example\\"));
    await tick();
    expect(one("[data-library-waiting]")).not.toBeNull();
    expect(calls.filter(([cmd]) => cmd === "library_waiting").length).toBe(reads + 1);
  });

  describe("in another folder of the project", () => {
    const TREE = "C:/example.worktrees/fix-login";
    const inTree: FolderWaits = { folder: TREE, own: false, waits: 2, declined: 1, agents: [{ node: "n1", name: "Quill" }, { node: "n2", name: "Robin" }] };

    beforeEach(() => {
      folders = [{ folder: "C:/example", own: true, waits: 1, declined: 0, agents: [] }, inTree];
      elsewhere = { [TREE]: waitingFor(waits("lint"), waits("review", { declined: true })) };
    });

    it("is a row of its own with who runs there, and what is approved there is that folder's version", async () => {
      await render();
      const row = one("[data-waiting-folder]")!;
      expect(all("[data-waiting-folder]")).toHaveLength(1);
      expect(row.textContent).toContain("fix-login");
      expect(row.textContent).toContain("Quill and Robin");
      expect(row.textContent).toContain("2");
      await press("[data-waiting-folder]");
      const page = one("[data-library-waiting]")!;
      expect(one("[data-waiting-in]")!.dataset.waitingIn).toBe(TREE);
      expect(page.textContent).toContain("In the folder of Quill and Robin");
      expect(page.textContent).toContain("You started without this version");
      elsewhere = {};
      folders = [];
      await press("[data-library-waiting] [data-approve]");
      expect(approvals()).toEqual([{ projectId: "p1", folder: TREE, program: null, chosen: [{ id: "lint", fingerprint: "of lint" }, { id: "review", fingerprint: "of review" }] }]);
      await tick();
      expect(one("[data-waiting-folder]")).toBeNull();
      expect(one("[data-nothing-waits]")!.textContent).toContain("Nothing waits for you");
    });

    it("opens there from the line of an agent that works in it, also when nothing waits any more", async () => {
      await render();
      await act(async () => showWhatWaits(TREE));
      await tick();
      expect(one("[data-waiting-in]")!.dataset.waitingIn).toBe(TREE);
      expect(calls.filter(([cmd, args]) => cmd === "library_waiting" && args.folder === TREE).length).toBeGreaterThan(0);
      await act(async () => showWhatWaits("C:/example.worktrees/done"));
      await tick();
      expect(one("[data-nothing-waits]")).not.toBeNull();
      expect(one("[data-approve]")).toBeNull();
    });

    it("is asked for once: the next visit opens as it always does", async () => {
      await render();
      await act(async () => showWhatWaits(TREE));
      await tick();
      expect(one("[data-waiting-in]")).not.toBeNull();
      await act(async () => root.unmount());
      root = createRoot(host);
      await render();
      expect(one("[data-waiting-in]")).toBeNull();
      expect(one("[data-library-item]")).not.toBeNull();
    });

    it("says the app's own fault there, not that nothing waits", async () => {
      elsewhere = { [TREE]: { ...waitingFor(), fault: true } };
      await render();
      await act(async () => showWhatWaits(TREE));
      await tick();
      expect(one("[data-nothing-waits]")).toBeNull();
      expect(one("[data-library-waiting]")!.textContent).toContain("This is its own fault");
    });

    it("is found with nothing shared and nothing waiting in the project's own folder", async () => {
      library = [];
      await render();
      expect(one("[data-library-empty]")).toBeNull();
      expect(one("[data-waiting-folder]")).not.toBeNull();
    });
  });

  describe("taking it back", () => {
    it("is offered only once something was approved, and where the app's root lets the person decide", async () => {
      await render();
      expect(one("[data-take-back]")).toBeNull();
      approved = 3;
      await back();
      expect(one("[data-take-back]")).not.toBeNull();
      await render(null);
      expect(one("[data-take-back]")).toBeNull();
    });

    it("takes nothing before the question is answered, which says what a running agent keeps, and reads again after it", async () => {
      approved = 3;
      await render();
      const taken = () => calls.filter(([cmd]) => cmd === "library_take_back").map(([, args]) => args);
      await press("[data-take-back]");
      expect(document.body.textContent).toContain("You approved 3 files and settings of this project.");
      expect(document.body.textContent).toContain("An agent at work keeps what it has");
      await act(async () => answerConfirm(false));
      expect(taken()).toEqual([]);
      await press("[data-take-back]");
      const reads = calls.filter(([cmd]) => cmd === "library_waiting").length;
      await act(async () => answerConfirm(true));
      await tick();
      expect(taken()).toEqual([{ projectId: "p1" }]);
      expect(toast.success).toHaveBeenCalledWith("3 approvals taken back", { description: "Agents at work keep what they have until their next start" });
      expect(calls.filter(([cmd]) => cmd === "library_waiting").length).toBeGreaterThan(reads);
    });
  });

  it("comes under every text it is for, and is for that very version", async () => {
    library = [PENDING];
    texts = [
      { path: ".dummyplane/skills/lint/SKILL.md", before: "Run\n", now: "Run it\n" },
      { path: ".dummyplane/skills/lint/run.mjs", before: null, now: "go()\n" },
    ];
    await render();
    expect(one('[data-said="approval"]')!.textContent).toContain("Changed since you approved it");
    const order = all("[data-text], [data-approval] [data-approve]").map((element) => element.dataset.text ?? "approve");
    expect(order).toEqual([".dummyplane/skills/lint/SKILL.md", ".dummyplane/skills/lint/run.mjs", "approve"]);
    library = [libraryItem("skill", "lint", { ...PENDING, approval: "approved" } as Partial<LibraryItem>)];
    await press("[data-approval] [data-approve]");
    expect(approvals()[0].chosen).toEqual([{ id: "shared:skill:lint", fingerprint: "now" }]);
    expect(one('[data-approval="approved"]')!.textContent).toContain("You approved this version");
  });

  it("cannot be pressed while its texts are not there", async () => {
    library = [PENDING];
    await render();
    expect(one("[data-approval]")).not.toBeNull();
    expect(one("[data-approve]")).toBeNull();
  });
});

it("opens a shared plugin in Plugins", async () => {
  library = [libraryItem("plugin", "kit", { name: "kit", content: { plugin: "kit@tools", marketplace: "acme/tools", release: "1.0", description: "" } })];
  await render();
  await press("[data-open-plugins]");
  expect(usePlugins.getState().asked).toEqual({ id: "kit@tools", name: "kit" });
  expect(openLibrary).toHaveBeenCalledWith("plugins");
});
