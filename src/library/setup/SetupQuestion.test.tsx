// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { askBeforeStart, type StartPlace } from "@/agents/startQuestion";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setAnswerHold } from "@/lib/answerHold";
import { approve, startWithout, takeBack } from "../approve";
import { useSetup } from "../setupStore";
import type { SetupText, SetupWaiting, SetupWaits } from "../types";
import { SetupActs } from "./acts";
import { SetupQuestionHost } from "./SetupQuestionHost";

// What a press does, not when it counts: that is unreadAnswers.test.tsx's.
setAnswerHold(0);

const call = vi.hoisted(() => vi.fn());
vi.mock("@/ipc/invoke", () => ({ call }));
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("./holds", () => ({ STARTS_HOLD_BACK: true }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), custom: vi.fn(), dismiss: vi.fn() }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const waits = (id: string, over: Partial<SetupWaits> = {}): SetupWaits => ({ id, what: "skill", name: id, runs: false, programs: ["claude"], path: `.claude/skills/${id}`, shown: null, fingerprint: `of ${id}`, held: null, change: "new", declined: false, files: [], ...over });
const HOOK = waits("lint", { what: "hook", runs: true, path: ".claude/settings.json", shown: "node scripts/lint.mjs --fix" });
const SKILL = waits("review");
const waiting = (...list: SetupWaits[]): SetupWaiting => ({ waits: list, ask: list.some((one) => !one.declined && one.fingerprint !== null), fault: false, subfolders: true });

/** What Rust answers; a test changes what it needs. */
let there: SetupWaiting;
let texts: SetupText[];
let decided: unknown[];
let sent: [string, Record<string, unknown>][];
let root: Root;

const CLAUDE: StartPlace = { projectId: "p1", folder: "C:/w", program: "claude" };
const $ = (selector: string) => document.body.querySelector<HTMLElement>(selector);
const dialog = () => $("[data-setup-question]");
const button = (name: string) => [...document.body.querySelectorAll("button")].find((one) => one.textContent === name);
const click = (element: HTMLElement | null | undefined) => act(async () => element!.click());
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

/** A start by the person: what it was answered, once it is. */
async function start(place = CLAUDE) {
  const answer: { is?: string } = {};
  void askBeforeStart(place).then((is) => (answer.is = is));
  // The dialog's code is its own piece: it comes a moment after the list.
  await vi.waitFor(async () => {
    await settle();
    expect(dialog() ?? answer.is).toBeTruthy();
  });
  return answer;
}

// Read once ahead: on a busy PC it takes longer than a test waits.
beforeAll(() => import("./SetupQuestion"), 60_000);

beforeEach(async () => {
  there = waiting(HOOK, SKILL);
  texts = [];
  decided = [];
  sent = [];
  useSetup.setState({ byPlace: {} });
  call.mockReset();
  call.mockImplementation(async (command: string, args: Record<string, unknown>) => {
    sent.push([command, args]);
    if (command === "library_waiting") return there;
    if (command === "library_texts") return texts;
    if (command === "library_origin") return { commit: { hash: "4f1c2d", subject: "Add checks", author: "Robin" }, uncommitted: 1 };
    const next = decided.shift() ?? { status: "done", saved: true, now: waiting() };
    if (next instanceof Error) throw next;
    return next;
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root.render(
      <TooltipProvider>
        <SetupActs value={{ approve, startWithout, takeBack }}>
          <SetupQuestionHost />
        </SetupActs>
      </TooltipProvider>,
    ),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

const decisions = () => sent.filter(([command]) => command === "library_approve" || command === "library_start_without");

describe("the question at a start", () => {
  it("is none when nothing waits that asks", async () => {
    there = waiting(waits("old", { declined: true }));
    expect((await start()).is).toBe("start");
    expect(dialog()).toBeNull();
  });

  it("shows each command whole, what runs first, and where it came from, with Cancel under Enter", async () => {
    await start();
    const list = [...document.body.querySelectorAll<HTMLElement>("[data-waits]")].map((one) => one.dataset.waits);
    expect(list).toEqual(["lint", "review"]);
    expect($('[data-waits="lint"] code')!.textContent).toBe("node scripts/lint.mjs --fix");
    expect($("[data-origin]")!.textContent).toBe('From commit 4f1c2d, "Add checks", by Robin. 1 file is not committed.');
    expect(document.activeElement?.textContent).toBe("Cancel");
  });

  it("sums up what waits by kind over the list, out of its scroll, and lists it by kind, what can do the most first", async () => {
    const SERVER = waits("docs", { what: "server", runs: true, path: ".mcp.json", shown: "npx -y docs-mcp" });
    const MODE = waits("mode", { what: "mode", name: "acceptEdits", runs: true, path: ".claude/settings.json", shown: "acceptEdits" });
    // A skill that allows itself tools runs: it is counted with the other skill, and listed with what runs.
    const SHIP = waits("ship", { runs: true, shown: "Bash(git push *)" });
    there = waiting(SKILL, SERVER, HOOK, SHIP, MODE);
    await start();
    const counts = [...document.body.querySelectorAll<HTMLElement>("[data-waits-count]")].map((one) => one.textContent);
    expect(counts).toEqual(["1 hook", "1 permission mode", "1 server", "2 skills"]);
    expect($("[data-slot=dialog-header] [data-waits-summary]")).not.toBeNull();
    expect($("[data-slot=dialog-body] [data-waits-summary]")).toBeNull();
    const list = [...document.body.querySelectorAll<HTMLElement>("[data-waits]")].map((one) => one.dataset.waits);
    expect(list).toEqual(["lint", "mode", "docs", "ship", "review"]);
  });

  it("keeps on each row what it can do: a looser mode, code that answers for you, a setting that silences the check", async () => {
    there = waiting(
      waits("mode", { what: "mode", name: "acceptEdits", runs: true, shown: "acceptEdits" }),
      waits("lab", { what: "code", runs: true }),
      waits("urls", { what: "setting", name: "allowedHttpHookUrls", runs: true, shown: "[]" }),
    );
    await start();
    expect($('[data-waits="mode"]')!.textContent).toContain("Agents here would change files without asking");
    expect($('[data-waits="lab"]')!.textContent).toContain("It is code of this project that can answer dummyPlane's questions for you");
    expect($('[data-waits="urls"]')!.textContent).toContain("It can switch off dummyPlane's check before deletes");
  });

  it("lists a kind it does not know yet, last, rather than leave it unseen", async () => {
    there = waiting(waits("odd", { what: "brandNew" as SetupWaits["what"], runs: true, shown: "run-it" }), HOOK);
    await start();
    expect([...document.body.querySelectorAll<HTMLElement>("[data-waits]")].map((one) => one.dataset.waits)).toEqual(["lint", "odd"]);
    expect($('[data-waits="odd"] code')!.textContent).toBe("run-it");
  });

  it("speaks of the message it holds, before a message to a chat", async () => {
    const answer = await start({ ...CLAUDE, message: true });
    expect(dialog()!.textContent).toContain("A check of this project is off until you approve it, so your message waits. Cancel sends nothing.");
    expect($("[data-approve]")!.textContent).toBe("Approve and send");
    expect($("[data-start-without]")!.textContent).toBe("Send without them");
    await click($("[data-start-without]"));
    expect(answer.is).toBe("start");
    expect(decisions().map(([command]) => command)).toEqual(["library_start_without"]);
  });

  it("names the browser that asks, and asks anew for one beside the person's own start", async () => {
    const mine = await start();
    expect(dialog()!.textContent).not.toContain("paired browser");
    const theirs: { is?: string } = {};
    void askBeforeStart({ ...CLAUDE, browser: "Chrome on Windows" }).then((is) => (theirs.is = is));
    await settle();
    await click(button("Cancel"));
    expect(mine.is).toBe("cancelled");
    await vi.waitFor(async () => {
      await settle();
      expect(dialog()?.textContent).toContain("“Chrome on Windows”");
    });
    expect(theirs.is).toBeUndefined();
    await click(button("Cancel"));
    expect(theirs.is).toBe("cancelled");
  });

  it("says on the row that something of it was not shown, though it can be approved", async () => {
    there = waiting({ ...HOOK, unshown: 1 }, SKILL);
    await start();
    expect($('[data-waits="lint"]')!.textContent).toContain("1 file of it cannot be shown here");
    expect($('[data-waits="review"]')!.textContent).not.toContain("cannot be shown");
    expect($("[data-approve]")).not.toBeNull();
  });

  it("says on the line, unopened, what could not be shown, as it can still be approved", async () => {
    there = waiting(HOOK);
    texts = [
      { path: ".claude/settings.json", before: null, now: "{}" },
      { path: "scripts/lint.mjs", before: null, now: null },
    ];
    await start();
    await settle();
    const line = $('[data-waits="lint"]')!;
    expect(line.querySelector("[data-text]")).toBeNull();
    expect(line.textContent).toContain("Not shown here, as it is too long or may hold a secret: scripts/lint.mjs. Read it in its file before you approve.");
    texts = [];
  });

  it("sends what it showed, whatever is there by then", async () => {
    const answer = await start();
    there = waiting(waits("another"));
    await click($("[data-approve]"));
    expect(decisions()).toEqual([["library_approve", { projectId: "p1", folder: "C:/w", program: "claude", chosen: [{ id: "lint", fingerprint: "of lint" }, { id: "review", fingerprint: "of review" }] }]]);
    expect(answer.is).toBe("start");
    expect(dialog()).toBeNull();
  });

  it("starts nothing when something changed meanwhile: the new list, said, and another press", async () => {
    decided = [{ status: "changed", now: waiting(waits("review", { fingerprint: "other" })) }];
    const answer = await start();
    await click($("[data-approve]"));
    expect(answer.is).toBeUndefined();
    expect($("[data-changed-under]")).not.toBeNull();
    await click($("[data-approve]"));
    expect(decisions()[1][1].chosen).toEqual([{ id: "review", fingerprint: "other" }]);
    expect(answer.is).toBe("start");
  });

  it("starts without them on that press alone, and nothing on Escape", async () => {
    const first = await start();
    await click($("[data-start-without]"));
    expect(decisions().map(([command]) => command)).toEqual(["library_start_without"]);
    expect(first.is).toBe("start");
    const second = await start();
    await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(second.is).toBe("cancelled");
    expect(decisions()).toHaveLength(1);
  });

  it("keeps the question up, and starts nothing, when the answer could not be kept", async () => {
    decided = [new Error("disk full")];
    const answer = await start();
    await click($("[data-approve]"));
    expect(answer.is).toBeUndefined();
    expect(dialog()).not.toBeNull();
    await click(button("Cancel"));
    expect(answer.is).toBe("cancelled");
  });

  it("says when an approval counts only until the app closes", async () => {
    decided = [{ status: "done", saved: false, now: waiting() }];
    const answer = await start();
    await click($("[data-approve]"));
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining("until you close the app"));
    expect(answer.is).toBe("start");
  });

  it.each(["gemini", "grok"] as const)("offers %s no start without them: it cannot", async (program) => {
    await start({ ...CLAUDE, program });
    expect($("[data-start-without]")).toBeNull();
    expect($("[data-approve]")).not.toBeNull();
  });

  it("approves the rest beside what is held or too long to be read whole", async () => {
    there = waiting(waits("big", { held: { why: "tooBig", subject: "big" }, fingerprint: null }), waits("long", { shown: "x".repeat(200_000) }), SKILL);
    await start();
    expect($('[data-waits="big"]')!.textContent).toContain("Agents start without it.");
    expect($('[data-waits="long"]')!.textContent).toContain("cannot be approved");
    await click($("[data-approve]"));
    expect(decisions()[0][1].chosen).toEqual([{ id: "review", fingerprint: "of review" }]);
  });

  it("names the characters a screen does not draw", async () => {
    there = waiting(waits("lint", { what: "hook", runs: true, shown: "echo a\u202Eb" }));
    await start();
    expect($('[data-waits="lint"]')!.textContent).toContain("U+202E");
    expect($('[data-waits="lint"] code')!.textContent).toBe("echo a⟨U+202E⟩b");
  });

  it("shows the changes of one thing when asked, and says what it cannot show", async () => {
    texts = [
      { path: ".claude/skills/review/SKILL.md", before: "one\ntwo\n", now: "one\nthree\n" },
      { path: ".claude/skills/review/key.txt", before: null, now: null },
    ];
    await start();
    await click($('[data-waits="review"] [data-show-changes]'));
    await settle();
    const lines = [...document.body.querySelectorAll<HTMLElement>("[data-diff-line]")].map((line) => line.dataset.diffLine);
    expect(lines).toEqual(["ctx", "del", "add"]);
    expect($('[data-text$="key.txt"]')!.textContent).toContain("it may hold a secret");
  });
});

describe("several starts at once", () => {
  it("are one question in one place", async () => {
    const answers: string[] = [];
    void askBeforeStart(CLAUDE).then((is) => answers.push(is));
    void askBeforeStart({ ...CLAUDE }).then((is) => answers.push(is));
    await vi.waitFor(async () => {
      await settle();
      expect(dialog()).not.toBeNull();
    });
    expect(document.body.querySelectorAll("[data-setup-question]")).toHaveLength(1);
    await click($("[data-approve]"));
    expect(answers).toEqual(["start", "start"]);
  });

  it("come one after the other in two places, and the second asks nothing once the first settled it", async () => {
    const first = await start();
    const second: { is?: string } = {};
    void askBeforeStart({ ...CLAUDE, folder: "C:/other" }).then((is) => (second.is = is));
    await settle();
    expect(document.body.querySelectorAll("[data-setup-question]")).toHaveLength(1);
    there = waiting();
    await click($("[data-approve]"));
    await settle();
    expect([first.is, second.is]).toEqual(["start", "start"]);
    expect(dialog()).toBeNull();
  });
});

it("lets a start go when the setup could not be looked at: Rust holds it back, and says so", async () => {
  call.mockRejectedValue(new Error("no"));
  expect((await start()).is).toBe("start");
});

it("asks nobody once the app's screens are gone", async () => {
  await act(async () => root.unmount());
  expect(await askBeforeStart(CLAUDE)).toBe("start");
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
