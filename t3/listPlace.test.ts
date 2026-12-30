/**
 * The order of the chat list: the chat last written to, or last come back, first, with the Working section off (as it is
 * by default) as with it on. The page's own sorting is run as our patches leave it where its source is synced
 * (`node t3/sync.mjs`), beside stand-ins for what it takes only types or a word from. The app's own list, drawn where the
 * page is not there, is held to the same order on the same chats.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readChat } from "../src/engine/manage/chat";
import { createInbox, isAtWork } from "../src/engine/manage/inbox";
import { buildList } from "../src/engine/manage/list";
import { chatPlaces, type Placed } from "../src/engine/manage/workPlace";
import { engineRow } from "../src/engine/ported/engineRow";
import { applyEdits } from "./edits.mjs";

const VENDOR = resolve(__dirname, "../vendor/t3code");
const synced = existsSync(VENDOR);
const { patches } = JSON.parse(readFileSync(resolve(__dirname, "manifest.json"), "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
const folder = mkdtempSync(join(tmpdir(), "dp-place-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const at = (minute: number) => new Date(Date.UTC(2026, 11, 30, 10, minute)).toISOString();
const ms = (minute: number) => Date.parse(at(minute));

describe("the moment a chat is placed by", () => {
  const chat = (made: number, sent: number | null, wrote: number | null = sent): Placed => ({ id: "a", environmentId: "pc", createdAt: at(made), latestRun: sent === null ? null : { requestedAt: at(sent) }, latestUserAuthoredMessageAt: wrote === null ? null : at(wrote) });

  it("is when it last came back, for one at rest", () => {
    expect(chatPlaces()(chat(1, 2), false, ms(9))).toBe(ms(9));
  });

  it("stays while its agent works: a wake, another agent's message and the end of its turn move nothing", () => {
    const place = chatPlaces();
    place(chat(1, 2), false, ms(9));
    // Started again by itself: its run is new, the person wrote nothing.
    expect(place(chat(1, 20, 2), true, ms(20))).toBe(ms(9));
    // Its turn ended, its background work goes on.
    expect(place(chat(1, 20, 2), true, ms(25))).toBe(ms(9));
    // It came back.
    expect(place(chat(1, 20, 2), false, ms(30))).toBe(ms(30));
  });

  it("is when the person wrote to it, at rest or at work", () => {
    const place = chatPlaces();
    place(chat(1, 2), false, ms(9));
    expect(place(chat(1, 12), true, ms(12))).toBe(ms(12));
    expect(place(chat(1, 12, 15), true, ms(12))).toBe(ms(15));
  });

  it("is its run's start for one at work since before the page was opened, and where the engine does not tell who wrote", () => {
    expect(chatPlaces()(chat(1, 12, 3), true, ms(14))).toBe(ms(12));
    expect(chatPlaces()({ ...chat(1, 12), latestUserAuthoredMessageAt: undefined }, true, ms(14))).toBe(ms(12));
  });

  it("forgets what it remembered once the person placed the chat by hand", () => {
    const place = chatPlaces();
    place(chat(1, 2), false, ms(40));
    expect(place({ ...chat(1, 12), activeOrderAt: at(30) }, true, ms(12))).toBe(ms(12));
  });
});

type Shell = Placed & { environmentId: string; [more: string]: unknown };
interface Inbox {
  createInboxReturnTracker: () => { observe: (threads: readonly Shell[]) => { isWorking: (thread: Shell) => boolean; returnedAt: (thread: Shell) => number | undefined } };
  sortInboxThreadsByReturn: (threads: readonly Shell[], returnedAt?: (thread: Shell) => number | undefined, context?: readonly Shell[], isWorking?: (thread: Shell) => boolean) => Shell[];
}

/** A file of the page's as the build reads it. */
function patched(file: string): string {
  const applied = applyEdits(readFileSync(join(VENDOR, file), "utf8"), patches[file]?.edits ?? []);
  if (!applied.ok) throw new Error(`${file}: a patch does not fit`);
  return applied.code!;
}

const STATE = "packages/client-runtime/src/state";
const page = globalThis as { __dpBridge?: unknown };

/** The page's sorting as the build reads it, in a folder of its own, what it needs of other files stood in for. */
function writeSorting() {
  const put = (name: string, code: string) => writeFileSync(join(folder, name), code);
  put("pinOrderKey.ts", readFileSync(join(VENDOR, "packages/shared/src/pinOrderKey.ts"), "utf8"));
  put("threadSort.ts", patched(`${STATE}/threadSort.ts`).replaceAll('"@t3tools/shared/pinOrderKey"', '"./pinOrderKey.ts"'));
  put("models.ts", 'export const threadRuntimeIsActive = (runtime) => ["preparing", "queued", "starting", "running", "waiting"].includes(runtime?.status);\n');
  put("threadSettled.ts", "export const effectiveSnoozed = () => false;\n");
  put("threadInbox.ts", patched(`${STATE}/threadInbox.ts`));
  const none = (...names: string[]) => names.map((name) => `export const ${name} = () => ({});\n`).join("");
  put("others.ts", `${none("foldSearchQuery", "rankSearchItems", "scoreThreadSearch", "threadSearchMatchKey", "threadSearchSubject", "ProjectId", "resolveSidebarRowLayout", "legacyThreadPullRequestKey", "resolveThreadCurrentPullRequestLink", "threadPullRequestKeyOf", "visibleThreadPullRequests")}
export const scopeThreadRef = (environmentId, threadId) => ({ environmentId, threadId });
export const scopedThreadKey = (ref) => ref.environmentId + ":" + ref.threadId;
export const threadKey = scopedThreadKey;
export const isShownUnderParent = () => false;
export const movedThreadCopyKeys = () => new Set();
`);
  const apart = (code: string) => code.replace(/from "(?:@t3tools\/[^"]*|\.\.\/[^"]*|\.\/(?:entities|threadSearch|threadShell|olderSettledThreads)\.ts)"/g, 'from "./others.ts"');
  put("threadGroups.ts", apart(patched(`${STATE}/threadGroups.ts`)));
  put("threadList.ts", apart(patched(`${STATE}/threadList.ts`)).replace('export * from "./threadListV2.ts";', ""));
}
const load = async <T,>(name: string) => (await import(/* @vite-ignore */ pathToFileURL(join(folder, name)).href)) as T;

describe.skipIf(!synced)("the list's order", () => {
  let inbox: Inbox;
  let tracker: ReturnType<Inbox["createInboxReturnTracker"]>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: ms(30) });
    page.__dpBridge = { placeAt: chatPlaces() };
    writeSorting();
    inbox = await load<Inbox>("threadInbox.ts");
    tracker = inbox.createInboxReturnTracker();
  });
  afterEach(() => {
    delete page.__dpBridge;
    vi.useRealTimers();
  });

  /** A chat made at `made`, last written to at `sent`, back at `back`; null while it works. */
  const chat = (id: string, made: number, sent: number, back: number | null, more: Partial<Shell> = {}): Shell => ({
    id,
    environmentId: "pc",
    createdAt: at(made),
    latestRun: { runId: `${id}-${sent}`, status: back === null ? "running" : "completed", requestedAt: at(sent), completedAt: back === null ? null : at(back) },
    runtime: { status: back === null ? "running" : "completed", activeRunId: back === null ? `${id}-${sent}` : null },
    latestUserAuthoredMessageAt: at(sent),
    ...more,
  });
  const listed = (chats: readonly Shell[]) => {
    const seen = tracker.observe(chats);
    return inbox.sortInboxThreadsByReturn(chats, seen.returnedAt, chats, seen.isWorking).map((one) => one.id);
  };

  it("has the chat last come back or last written to first, not the one made last", () => {
    // Hulk, made first, was written to again after all the others.
    expect(listed([chat("Thor", 1, 1, 2), chat("Hulk", 0, 20, 21), chat("Robin", 7, 7, 8), chat("Storm", 4, 4, 5)])).toEqual(["Hulk", "Robin", "Storm", "Thor"]);
  });

  it("moves a chat up when the person writes to it and when it comes back, and none while it works", () => {
    const others = [chat("Robin", 7, 7, 8), chat("Storm", 4, 4, 5)];
    expect(listed([chat("Thor", 1, 1, 2), ...others])).toEqual(["Robin", "Storm", "Thor"]);
    expect(listed([chat("Thor", 1, 10, null), ...others])).toEqual(["Thor", "Robin", "Storm"]);
    // Robin comes back after it.
    const robin = [chat("Robin", 7, 11, 12), others[1]!];
    expect(listed([chat("Thor", 1, 10, null), ...robin])).toEqual(["Robin", "Thor", "Storm"]);
    // Thor's turn ends while its background work goes on, then a wake starts another run: it stays.
    const wakes = { latestUserAuthoredMessageAt: at(10) };
    expect(listed([chat("Thor", 1, 10, null, { latestRun: { runId: "Thor-10", status: "waiting", requestedAt: at(10), completedAt: at(14) } as Shell["latestRun"] }), ...robin])).toEqual(["Robin", "Thor", "Storm"]);
    expect(listed([chat("Thor", 1, 16, null, wakes), ...robin])).toEqual(["Robin", "Thor", "Storm"]);
    vi.setSystemTime(ms(18) + 100);
    expect(listed([chat("Thor", 1, 16, 18, wakes), ...robin])).toEqual(["Robin", "Thor", "Storm"]);
    // The page waits two seconds for a run that follows at once, then it is back.
    vi.advanceTimersByTime(2_100);
    expect(listed([chat("Thor", 1, 16, 18, wakes), ...robin])).toEqual(["Thor", "Robin", "Storm"]);
  });

  it("puts a chat that asks something on top, and leaves it there while it goes on", () => {
    const others = [chat("Robin", 7, 7, 8), chat("Storm", 4, 9, null)];
    expect(listed([chat("Thor", 1, 5, null), ...others])).toEqual(["Storm", "Robin", "Thor"]);
    expect(listed([chat("Thor", 1, 5, null, { hasPendingApprovals: true }), ...others])).toEqual(["Thor", "Storm", "Robin"]);
    expect(listed([chat("Thor", 1, 5, null), ...others])).toEqual(["Thor", "Storm", "Robin"]);
  });

  it("keeps a place given by hand while the chat works, until it comes back", () => {
    const others = [chat("Robin", 7, 7, 8), chat("Storm", 4, 4, 5)];
    const last = { activeOrderKey: "zz", activeOrderAt: at(20) };
    expect(listed([chat("Thor", 1, 10, null), ...others])).toEqual(["Thor", "Robin", "Storm"]);
    expect(listed([chat("Thor", 1, 10, null, last), ...others])).toEqual(["Robin", "Storm", "Thor"]);
    expect(listed([chat("Thor", 1, 22, null, { ...last, latestUserAuthoredMessageAt: at(10) }), ...others])).toEqual(["Robin", "Storm", "Thor"]);
  });

  it("is asked for whether the Working section is on or off, for the rows and for where a dragged one lands", () => {
    expect(patched(`${STATE}/threadList.ts`)).toContain(": workingShelfEnabled || input.inboxOrder\n        ? sortInboxThreadsByReturn(active, input.inboxReturnAt, visibleThreads, input.isWorking)");
    const list = patched("apps/web/src/components/Sidebar.tsx");
    expect(list).toContain("inboxReturns.observe(sortActiveBySend ? null : threads)");
    expect(list).toContain("    inboxOrder: true,\n    isWorking: inboxObservation.isWorking,");
    expect(list).toContain("folderGroups === null ? inboxActiveOrder(partition.inboxReturnAt, partition.inboxWorking) : undefined");
  });
});

interface Lists {
  partitionThreadList: (input: Record<string, unknown>) => { activeThreads: readonly Shell[]; workingThreads: readonly Shell[] };
}

describe.skipIf(!synced)("the app's own list and the page's", () => {
  afterEach(() => {
    delete page.__dpBridge;
    vi.useRealTimers();
  });

  type Raw = Record<string, unknown>;
  /** A row of the engine's as the page reads it (presentThreadShell), of what its sorting reads. */
  const shellOf = (raw: Raw): Shell => {
    const [task] = raw.pendingBackgroundTasks as unknown[];
    const request = raw.pendingRuntimeRequest as { kind: string } | null;
    return {
      ...(raw as unknown as Placed),
      environmentId: "pc",
      latestRun: raw.latestRunId ? ({ runId: raw.latestRunId, status: raw.status === "idle" ? "completed" : raw.status, requestedAt: raw.latestRunRequestedAt, completedAt: raw.latestRunCompletedAt } as Shell["latestRun"]) : null,
      runtime: raw.latestRunId ? { status: task ? "idle" : raw.status, activeRunId: raw.activeRunId } : null,
      hasPendingApprovals: request !== null && request.kind !== "user_input",
      hasPendingUserInput: request?.kind === "user_input",
    };
  };

  /** The same chats, one thing happening to one of them at a time, read by both lists after each. */
  async function compare(seed: number, steps: number) {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: ms(0) });
    page.__dpBridge = { placeAt: chatPlaces() };
    writeSorting();
    const tracker = (await load<Inbox>("threadInbox.ts")).createInboxReturnTracker();
    const { partitionThreadList } = await load<Lists>("threadList.ts");
    const inbox = createInbox();
    let state = seed;
    const pick = (below: number) => ((state = (state * 1_103_515_245 + 12_345) % 2_147_483_648) >> 8) % below;
    const now = () => new Date().toISOString();
    const rows = new Map<string, Raw>();
    const change = (id: string, more: Raw) => rows.set(id, { ...rows.get(id)!, ...more });
    let made = 0;
    const make = () => {
      const id = `chat-${String.fromCharCode(97 + ((made * 7) % 26))}${made++}`;
      const group = [null, null, null, { id: "g1", name: "One" }, { id: "g2", name: "Two" }][pick(5)];
      rows.set(id, engineRow(id, { createdAt: now(), group }));
    };
    const run = (id: string, byPerson: boolean) => change(id, { status: "running", latestRunId: `${id}-${now()}`, activeRunId: `${id}-${now()}`, latestRunRequestedAt: now(), latestRunCompletedAt: null, pendingBackgroundTasks: [], pendingRuntimeRequest: null, ...(byPerson ? { latestUserAuthoredMessageAt: now() } : {}) });
    const done = { status: "completed", activeRunId: null, pendingRuntimeRequest: null };
    const happens: [string, (id: string, raw: Raw) => void][] = [
      ["written to", (id) => run(id, true)],
      ["written to while it works", (id, raw) => (raw.status === "running" ? change(id, { latestUserAuthoredMessageAt: now() }) : run(id, true))],
      ["a wake", (id) => run(id, false)],
      ["comes back", (id, raw) => raw.status === "running" && change(id, { ...done, latestRunCompletedAt: now() })],
      ["its turn ends, its background work goes on", (id, raw) => raw.status === "running" && change(id, { ...done, latestRunCompletedAt: now(), pendingBackgroundTasks: [{ kind: "subagent" }] })],
      ["asks", (id, raw) => raw.status === "running" && change(id, { pendingRuntimeRequest: { id: "r", kind: pick(2) ? "command" : "user_input", createdAt: now() } })],
      ["is answered", (id, raw) => raw.pendingRuntimeRequest && change(id, { pendingRuntimeRequest: null })],
      ["placed by hand", (id) => change(id, { activeOrderKey: `${"bfkpuz"[pick(6)]}n`, activeOrderAt: now() })],
      ["settled or back", (id, raw) => (raw.settledOverride ? change(id, { settledOverride: null, settledAt: null, unsettledAt: now() }) : raw.status !== "running" && change(id, { settledOverride: "settled", settledAt: now() }))],
      ["another is made", make],
    ];
    for (let i = 0; i < 5; i++) {
      make();
      vi.advanceTimersByTime(60_000);
    }
    const told: string[] = [];
    let moves = 0;
    let last = "";
    for (let step = 0; step < steps; step++) {
      const ids = [...rows.keys()];
      const id = ids[pick(ids.length)]!;
      const [what, does] = happens[pick(made > 11 ? 9 : 10)]!;
      does(id, rows.get(id)!);
      told.push(`${id}: ${what}`);
      const threads = () => [...rows.values()].map(shellOf);
      const read = () => {
        const all = threads();
        const seen = tracker.observe(all);
        const input = { threads: all, now: now(), inboxOrder: true, isWorking: seen.isWorking, inboxReturnAt: seen.returnedAt };
        const theirs = (shelf: boolean) => partitionThreadList({ ...input, workingShelfEnabled: shelf }).activeThreads.map((one) => one.id);
        return { off: theirs(false), on: theirs(true) };
      };
      read();
      // The page waits two seconds before it takes a chat for back; the app's list takes it at once.
      const chats = [...rows.values()].map((raw) => readChat(raw)!);
      const ours = buildList(chats, { now: now(), inbox }).active;
      vi.advanceTimersByTime(2_500);
      const { off, on } = read();
      const said = told.slice(-6).join("; ");
      expect(ours.map((chat) => chat.id), `seed ${seed}, step ${step}: ${said}`).toEqual(off);
      expect(ours.filter((chat) => chat.group || !isAtWork(chat)).map((chat) => chat.id), `the Working section on, seed ${seed}, step ${step}: ${said}`).toEqual(on);
      if (off.join() !== last) moves++;
      last = off.join();
      vi.advanceTimersByTime(57_500);
    }
    return moves;
  }

  it("stand in one order whatever happens to the chats, with the Working section off and on", async () => {
    for (const seed of [1, 7, 42, 2026, 90_210, 555_555]) expect(await compare(seed, 150), `seed ${seed}: the order changed`).toBeGreaterThan(20);
  });
});
