import { describe, expect, it } from "vitest";
import { accountsMessages } from "@/accounts/messages";
import { engineMessages } from "@/engine/messages";
import { agentsMessages, inLine, stateWords } from "@/agents/messages";
import { geminiExtensionMessages } from "@/agents/geminiExtensionMessages";
import { summaryParts } from "@/agents/groupSummary";
import { appMessages } from "@/app/messages";
import { catalogMessages } from "@/commands/catalog/messages";
import { loopsMessages } from "@/loops/messages";
import { missionMessages } from "@/mission/messages";
import { nodesMessages } from "@/nodes/messages";
import { subagentMessages } from "@/nodes/subagent/messages";
import { kanbanMessages } from "@/kanban/messages";
import { kanbanBoardMessages } from "@/nodes/kanban/boardMessages";
import { notificationsMessages } from "@/notifications/messages";
import { reviewMessages } from "@/review/messages";
import { shellMessages } from "@/shell/messages";
import { readSource, sourceFiles } from "@/theme/cssBlocks";
import { messages } from "./index";

it("names one action with one word across the menus and the palette (final review R5a)", () => {
  expect(messages(shellMessages).toolRail.launchAgent).toBe("Add to canvas");
  const labels = messages(catalogMessages).commands;
  expect(labels["group.linkFleet"].label).toBe("Link a Fleet");
  expect(labels["fleet.link"].label).toBe("Link");
  expect(labels["project.close"].label).toBe("Close the project");
  expect(labels["workspace.delete"].label).toBe("Delete the canvas");
  expect(labels["workspace.close"].label).toBe("Close the canvas");
  expect(labels["group.close"].label).toBe("Close the group");
  expect(labels["group.rename"].label).toBe("Rename the group");
});

it("counts in proper English", () => {
  expect(messages(missionMessages).linked(1)).toBe("1 agent linked");
  expect(messages(missionMessages).linked(2)).toBe("2 agents linked");
  expect(messages(reviewMessages).moreLines(1)).toBe("… 1 more line");
  expect(messages(reviewMessages).moreLines(3)).toBe("… 3 more lines");
  expect(messages(agentsMessages).resumeAll.stayStopped(1)).toBe("1 finished or asleep agent stays stopped");
  expect(messages(agentsMessages).resumeAll.stayStopped(3)).toBe("3 finished or asleep agents stay stopped");
});

it("tells that the local server is down, and names a new Fleet", () => {
  expect(messages(appMessages).hooksDown).toBe("dummyPlane cannot see what agents are doing");
  expect(messages(appMessages).hooksDownWhy).toBe("Working, Waiting and Ready may be wrong. Restart dummyPlane");
  expect(messages(nodesMessages).fleet.defaultName).toBe("Fleet");
});

it("says what dummyPlane really reads in a Claude profile's folder (review)", () => {
  const text = accountsMessages.description;
  expect(text).not.toContain("reads nothing");
  expect(text).toContain("settings.json");
});

describe("one-sentence UI strings end without a period", () => {
  /** What keeps its period: text an agent reads, and the clauses of a paragraph the app joins (the clean-up's report, a link's reason). */
  const KEEPS_ITS_PERIOD = [
    "Give a short progress check",
    "Continue: pick up where you stopped",
    "Tests are failing: read the output",
    "Name of a note from the list",
    "name must be a text",
    "No notes in this project.",
    // The leftovers' question: its plan is a paragraph the app joins from sentences (what goes, what stays, what is put aside).
    "Removes ${",
    "Keeps ${",
    "Files nothing makes again",
    "Removed: ${",
    "Uncommitted work saved as",
    "Kept: ${",
    "Left open: ${",
    "are linked, but not grouped",
    // Two sentences, where the template's own quotes hide the second from the scan below.
    "Its agents close; ",
    // The end of `cleanedMoved`'s template, which holds a template of its own.
    '.join("; ")}.',
  ];

  it("drops the final period of a short text, and keeps it only inside several sentences", () => {
    const found: string[] = [];
    for (const [path, text] of Object.entries(sourceFiles())) {
      if (!/(^|\/)messages\w*\.ts$/.test(path) || path.startsWith("mcp/")) continue;
      text.split("\n").forEach((line, index) => {
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
        for (const [, , literal] of line.matchAll(/(["`])((?:(?!\1)[^\\]|\\.)*?)\1/g)) {
          const bare = literal.replace(/\$\{[^}]*\}/g, "X");
          if (!bare.endsWith(".") || bare.endsWith("...") || !/[A-Za-z]{2}/.test(bare)) continue;
          if (/[.?!]\s+[A-Z]/.test(bare)) continue;
          if (KEEPS_ITS_PERIOD.some((start) => literal.includes(start))) continue;
          found.push(`${path}:${index + 1} ${literal}`);
        }
      });
    }
    expect(found).toEqual([]);
  });
});

describe("an option is named for what it does, with no dots after it", () => {
  /** What ends on "…" and is no option: work under way (a word in -ing), and the example a text field or a hint holds. */
  const isNoOption = (key: string, text: string) => /\b\p{L}+ing\b/iu.test(text) || /placeholder|hint|next$/i.test(key);

  function dotted(source: string): string[] {
    return source.split("\n").flatMap((line) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return [];
      return [...line.matchAll(/([\w.]+)"?:\s*(?:\([^)]*\)\s*=>\s*|e\()?(["`])((?:(?!\2)[^\\]|\\.)*?)(?:…|\.\.\.)\2/g)].filter(([, key, , text]) => !isNoOption(key, text)).map(([, key, , text]) => `${key}: ${text}`);
    });
  }

  it("keeps the dots for work under way and a field's example", () => {
    const found = Object.entries(sourceFiles()).flatMap(([path, text]) => (/(^|\/)\w*[mM]essages\w*\.ts$/.test(path) && !path.startsWith("mcp/") ? dotted(text).map((one) => `${path} ${one}`) : []));
    expect(found).toEqual([]);
  });

  it("sees an option in each way the messages write one", () => {
    const sample = ['  allSettings: "All settings…",', '  add: { row: "New tag…", placeholder: "Write a note…" },', "  remove: (count: number) => `Remove ${count}…`,", '  "scene.png": e("Export as image…", "png"),', '  reading: "Reading the notes…",'].join("\n");
    expect(dotted(sample)).toEqual(["allSettings: All settings", "row: New tag", "remove: Remove ${count}", "scene.png: Export as image"]);
  });
});

/** Every text of a messages object that is a string, with where it stands: the functions need arguments and are left out. */
function leaves(value: unknown, path: string[] = []): [string, string][] {
  if (typeof value === "string") return [[path.join("."), value]];
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) => leaves(child, [...path, key]));
}

describe("one state vocabulary (Working, Waiting, Ready, Blocked, Failed, Exited; Done for an agent that reported)", () => {
  it("writes the table once", () => {
    expect(stateWords).toEqual({ working: "Working", waiting: "Waiting", ready: "Ready", blocked: "Blocked", failed: "Failed", exited: "Exited", done: "Done" });
  });

  it("reads it in the status pill and the foot, which say the pill's words", () => {
    const pill = messages(nodesMessages).pill;
    for (const state of ["working", "waiting", "ready", "blocked", "failed", "exited", "done"] as const) expect(pill[state]).toBe(stateWords[state]);
    expect(pill.exitedWith(2)).toBe("Exited · 2");
    const bar = messages(nodesMessages).budgetBar;
    expect([bar.done(5, 20), bar.blocked(5, 20), bar.failed(5, 20)]).toEqual(["Done in 5 min of 20", "Blocked after 5 min of 20", "Failed after 5 min of 20"]);
  });

  it("reads it in the panel's filters: the resting filter is Done, the one place it means more than a report", () => {
    const { filters } = messages(agentsMessages);
    expect([filters.all, filters.waiting, filters.working, filters.done]).toEqual(["All", "Needs you", stateWords.working, stateWords.done]);
  });

  it("reads it in the group counts, lowercase in a line, worst first", () => {
    const words = summaryParts({ members: 3, waiting: 1, working: 1, ready: 1 }).map((part) => part.text);
    expect(words).toEqual(["3", "1 needs you", `1 ${inLine(stateWords.working)}`]);
    expect(summaryParts({ members: 2, waiting: 0, working: 0, ready: 2 }).map((part) => part.text)).toEqual(["2", inLine(stateWords.ready)]);
  });

  it("reads it in the mission's rows and the card's chip", () => {
    const mission = messages(missionMessages);
    expect(mission.agent).toEqual({ travaille: "working", attend: "waiting", inactif: "ready", arrêté: "stopped" });
    expect(mission.report).toEqual({ termine: "done", bloque: "blocked", echec: "failed" });
    expect(mission.morning.done).toBe(stateWords.done);
    expect(messages(kanbanBoardMessages).agentState).toEqual({ blocked: stateWords.blocked, failed: stateWords.failed });
    const { words } = messages(kanbanMessages).carrier;
    expect([words.working, words.waiting, words.idle, words.left]).toEqual([stateWords.working, stateWords.waiting, stateWords.ready, stateWords.exited].map(inLine));
  });

  it("reads it in the alerts: a report says its own word, a turn that ended without one says Ready", () => {
    const { finishAlert, notification } = messages(shellMessages);
    expect(finishAlert.states).toEqual({ done: stateWords.done, blocked: stateWords.blocked, failed: stateWords.failed, finished: stateWords.ready, interrupted: messages(engineMessages).states.interrupted });
    expect(notification.waiting).toBe(stateWords.waiting);
    expect(notification.title("Batman", finishAlert.states.finished)).toBe("Batman · Ready");
  });

  it("retires Running and keeps Waiting to one meaning: a console works, a Fleet at rest is Ready for a goal, the queue is Queued (audit 3 F-64)", () => {
    expect(Object.keys(messages(nodesMessages).pill)).not.toContain("running");
    expect(Object.values(messages(nodesMessages).pill)).not.toContain("Running");
    expect(messages(subagentMessages).working).toBe(stateWords.working);
    expect(messages(missionMessages).state.redaction).toBe("Ready for a goal");
    expect(messages(missionMessages).queued(2)).toBe("Queued (2)");
    const doc = readSource("../docs/design-system.md");
    const part = doc.slice(doc.indexOf("\n## Words"), doc.indexOf("\n## ", doc.indexOf("\n## Words") + 1));
    for (const word of ["Queued", "Running is no word", "hollow square"]) expect(part, word).toContain(word);
  });

  it("calls a loop's trigger by the table's word, not the internal idle", () => {
    expect(messages(loopsMessages).dialog.triggers.idle).toBe("An agent becomes ready");
  });

  it("is the table the design system's Words part writes, with the event words that stay", () => {
    const doc = readSource("../docs/design-system.md");
    const at = doc.indexOf("\n## Words");
    expect(at).toBeGreaterThan(0);
    const part = doc.slice(at, doc.indexOf("\n## ", at + 1));
    for (const word of Object.values(stateWords)) expect(part, word).toContain(word);
    const events = [messages(nodesMessages).pill.stopped, messages(nodesMessages).pill.left, messages(notificationsMessages).types.finished, messages(missionMessages).state.terminee];
    expect(events).toEqual(["Stopped", "Agent exited", "Finished", "Finished"]);
    for (const word of events) expect(part, word).toContain(word);
    // The sentence rule the first describe holds the messages to.
    expect(part).toContain("ends without a period");
    expect(part).toContain("periods between its sentences");
  });

  it("shows no internal id or word: nouveau, idle and the French keys are never in a visible text", () => {
    const modules = { agentsMessages, appMessages, catalogMessages, loopsMessages, missionMessages, nodesMessages, notificationsMessages, shellMessages };
    const internal = /\b(nouveau|inactif|travaille|attend|idle)\b|arrêté/i;
    // Plain English that names the act: the agents it stops are those doing nothing.
    const real = new Set(["shellMessages.settings.stopIdle"]);
    for (const [name, module] of Object.entries(modules)) {
      for (const [path, text] of leaves(module)) if (!real.has(`${name}.${path}`)) expect(text, `${name}.${path}`).not.toMatch(internal);
    }
    // A plan row names the agent a task opens as "new agent", whatever the id it is kept under.
    expect(messages(missionMessages).newAgent).toBe("new agent");
  });
});

it("says who an update stops in a line, singular or plural", () => {
  const { willStop } = messages(shellMessages).update;
  expect(willStop(["Batman"])).toBe("Batman stops now and resumes after the restart");
  expect(willStop(["Batman", "Robin"])).toBe("Batman, Robin stop now and resume after the restart");
});

describe("a hint says what the person gets or risks in a few words (audit 3, D-1d)", () => {
  /** Longer than this is a paragraph: the how goes behind a "Why?", not in the hint. */
  const MAX_WORDS = 12;
  /**
   * The hints still over it, by file: a ratchet. A file not listed may have none, a listed one no more than its count, and the
   * list fails while it holds more than the hints need, so it only shrinks. The one left is the how, behind the overnight dialog's "Why only a guard?".
   */
  const OVER: Record<string, number> = { "mission/messages.ts": 1 };

  /** A hint is a string under a key named for one (`hint`, `modelHint`, `defaultAgentHint`), or under a `hints:` object (Settings'). */
  function longHints(text: string): string[] {
    const found: string[] = [];
    let inHints: number | null = null;
    for (const line of text.split("\n")) {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;
      const indent = line.length - line.trimStart().length;
      if (inHints !== null && line.trim().startsWith("}") && indent <= inHints) inHints = null;
      if (/^\s*hints:\s*\{\s*$/.test(line)) inHints = indent;
      const named = /\b\w*[Hh]int\w*\s*:\s*(["`])((?:(?!\1)[^\\]|\\.)*)\1/.exec(line);
      const inside = inHints !== null && indent > inHints ? /^\s*\w+\s*:\s*(["`])((?:(?!\1)[^\\]|\\.)*)\1/.exec(line) : null;
      const literal = (named ?? inside)?.[2];
      if (literal === undefined) continue;
      // The separators (· and the like) are no words.
      const words = literal.replace(/\$\{[^}]*\}/g, "X").trim().split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
      if (words > MAX_WORDS) found.push(literal);
    }
    return found;
  }

  const counts = new Map<string, number>();
  for (const [path, text] of Object.entries(sourceFiles())) {
    if (!/(^|\/)messages\w*\.ts$/.test(path) || path.startsWith("mcp/")) continue;
    const found = longHints(text);
    if (found.length > 0) counts.set(path.replace(/\\/g, "/"), found.length);
  }

  it("holds every hint to twelve words, but those the list names", () => {
    const unlisted = [...counts].filter(([path]) => !(path in OVER)).map(([path, count]) => `${path}: ${count}`);
    expect(unlisted, "a hint is over twelve words: say what the person gets or risks, and put the how behind a Why?").toEqual([]);
  });

  it("lets the list only shrink", () => {
    for (const [path, max] of Object.entries(OVER)) {
      const count = counts.get(path) ?? 0;
      expect(count, `${path} has more long hints than its allowance`).toBeLessThanOrEqual(max);
      expect(count, `${path} has fewer: lower its allowance to ${count}`).toBe(max);
    }
  });

  it("reads Settings' hints too, from their object", () => {
    const sample = ["export const settingsMessages = {", "  hints: {", '    long: "One two three four five six seven eight nine ten eleven twelve thirteen",', '    short: "Short enough",', "  },", '  other: "Not a hint but long enough to be counted if it were: one two three four five six seven",', "};"].join("\n");
    expect(longHints(sample)).toHaveLength(1);
  });
});

describe("a dialog's body says what the person decides on, and keeps what protects their files (audit 3 F-41, verify run 1)", () => {
  const words = (text: string) => text.trim().split(/\s+/).length;

  it("asks about Gemini's extension in two short sentences that still say what changes and what does not", () => {
    const text = messages(geminiExtensionMessages).description("Gemini");
    expect(words(text)).toBeLessThanOrEqual(25);
    expect(text).toContain("changes nothing else in its folder");
    expect(text).toContain("no dummyPlane tools");
  });

  it("says in one line what the empty notifications are for", () => {
    expect(words(messages(notificationsMessages).empty)).toBeLessThanOrEqual(12);
  });

  it("asks the leftovers' question in counts and reasons, the files put aside said where their lines stand", () => {
    const t = messages(missionMessages).leftovers;
    const plan = [
      t.removes({ worktrees: 1, wip: 1, branches: 1, folders: 0, target: "main" }),
      t.keeps({ worktrees: 1, worktreeReasons: "a terminal is open", branches: 1, branchReasons: "2 commits not on main" }),
    ].join(" ");
    expect(words(plan)).toBeLessThanOrEqual(35);
    // The guarantee about ignored files and .env files is a line of the details, beside the lines that name them.
    const panel = readSource("mission/MissionPanel.tsx");
    expect(panel).not.toContain("plan.aside ? t.aside");
    expect(panel).toContain("{plan.aside && <li");
  });
});
