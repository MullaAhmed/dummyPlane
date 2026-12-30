import { readdirSync, readFileSync } from "node:fs";
import { join, posix, relative, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

// It reads the whole source tree: slow under the load of the full suite.
vi.setConfig({ testTimeout: 90_000 });

/*
 * Nothing of the Library may reach an agent: not its tools (they run in this very window), not a start, a mission, the
 * Decider, a dialog's answer, nor an undo. What approves, declines or saves as the user lives in this folder, so a path
 * to it would let an agent approve what it wrote (docs/design/library.md, "Why an agent cannot approve").
 */

const SRC = resolve(__dirname, "..");

/** Every source file but the tests, from `src`. */
const files = new Set(
  readdirSync(SRC, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.(test|stories)\.tsx?$/.test(entry.name))
    .map((entry) => relative(SRC, join(entry.parentPath, entry.name)).replace(/\\/g, "/")),
);

const texts = new Map<string, string>();
function textOf(file: string): string {
  const text = texts.get(file) ?? readFileSync(join(SRC, file), "utf8");
  texts.set(file, text);
  return text;
}

/** Every module `file` names: imports, re-exports, bare imports and `import()`. Types count too, which is stricter. */
function named(file: string): string[] {
  return [...textOf(file).matchAll(/(?:\bfrom|\bimport|\bimport\()\s*["']([^"']+)["']/g)].flatMap(([, name]) => {
    const base = name.startsWith("@/") ? name.slice(2) : name.startsWith(".") ? posix.join(posix.dirname(file), name) : null;
    const found = base === null ? undefined : ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map((end) => base + end).find((path) => files.has(path));
    return found ? [found] : [];
  });
}

function reachedFrom(entry: string): string[] {
  const seen = new Set<string>([entry]);
  for (const file of seen) for (const next of named(file)) seen.add(next);
  return [...seen];
}

/** Where an agent, or the app on its own, starts something. */
const ENTRIES = [
  "mcp/router.ts",
  "nodes/terminal/session.ts",
  "engine/chatSession.ts",
  "engine/chatAnswers.ts",
  "engine/together/tools.ts",
  "mission/launch.ts",
  "mission/manager.ts",
  "autonomy/decider.ts",
  "autonomy/dispatch.ts",
  "agents/dialogs.ts",
  "agents/answeredDialogs.ts",
  "agents/personStart.ts",
  "agents/sceneUndo.ts",
  "kanban/undoable.ts",
  "suggestions/accept.ts",
];

/** Only a press of the user's decides: what approves, and what saves as them. */
const DECIDE = ["library/approve.ts", "library/mine.ts"];

/**
 * The screens that may hold what decides as the user, each for a press of theirs. Add one only when it is drawn by a person's
 * click and no agent's tool can press it.
 */
const SCREENS: Record<string, string[]> = {
  "library/approve.ts": ["App.tsx"],
  "library/mine.ts": ["App.tsx", "studio/CodeWorkspace.tsx", "studio/QuitPrompt.tsx"],
  "library/setupStore.ts": [],
};

describe("what agents can reach", () => {
  it.each(ENTRIES)("%s leads to nothing of the Library", (entry) => {
    expect(files).toContain(entry);
    expect(reachedFrom(entry).filter((file) => file.startsWith("library/"))).toEqual([]);
  });

  it("shows what is shared, in the Library, with nothing that decides", () => {
    const reached = reachedFrom("libraryPage/sections.tsx");
    expect(reached).toContain("library/LibrarySection.tsx");
    expect(reached.filter((file) => DECIDE.includes(file))).toEqual([]);
    // Nor by a name in its own folder: the Library's screens get the decisions from the app's root.
    const naming = [...files].filter((file) => file.startsWith("library/") && named(file).some((name) => DECIDE.includes(name)));
    expect(naming).toEqual([]);
  });

  it("does follow the imports", () => {
    // Else the above would pass on nothing.
    expect(reachedFrom("mcp/router.ts").length).toBeGreaterThan(500);
    expect(reachedFrom("App.tsx")).toContain("library/mine.ts");
  });

  it("names the Library's commands in its own folder only", () => {
    const naming = [...files].filter((file) => /["'`]library_/.test(textOf(file)));
    expect(naming.sort()).toEqual(["library/approve.ts", "library/ipc.ts", "library/mine.ts"]);
  });

  it("takes an approval back from the file of the user's decisions alone", () => {
    expect([...files].filter((file) => /["'`]library_take_back["'`]/.test(textOf(file)))).toEqual(["library/approve.ts"]);
  });

  it("adds a shared item to the user's own, or brings one in, at their press in the Library alone", () => {
    const using = (name: RegExp) => [...files].filter((file) => name.test(textOf(file))).sort();
    // Each screen that has the button stands here: none but the Library's own, which the entries above never reach.
    expect([...files].filter((file) => named(file).includes("library/addToMine.ts"))).toEqual(["library/AddDialog.tsx"]);
    expect(using(/\bapprovedCopy\(/)).toEqual(["library/addToMine.ts"]);
    expect(using(/["'`]library_copy["'`]/)).toEqual(["library/ipc.ts"]);
    expect(using(/\bbringIn\(/)).toEqual(["library/store.ts"]);
    expect(using(/\bimportFrom\(/)).toEqual(["library/ImportDialog.tsx"]);
  });

  it("is told of every screen that decides as the user", () => {
    for (const [module, screens] of Object.entries(SCREENS)) {
      const importers = [...files].filter((file) => !file.startsWith("library/") && named(file).includes(module));
      expect(importers.sort(), module).toEqual(screens);
    }
  });

  it("is read by screens only", () => {
    // No start, mission nor tool: one that asks goes through `agents/startQuestion.ts`, which knows nothing of the Library.
    const importers = [...files].filter((file) => !file.startsWith("library/") && named(file).some((name) => name.startsWith("library/")));
    expect(importers.sort()).toEqual(["App.tsx", "libraryPage/sections.tsx", "studio/CodeWorkspace.tsx", "studio/QuitPrompt.tsx"]);
    expect(reachedFrom("agents/startQuestion.ts")).toEqual(["agents/startQuestion.ts"]);
  });

  it("is told of every screen that saves as the user through what the root gives", () => {
    const using = (name: RegExp) => [...files].filter((file) => !file.startsWith("library/") && name.test(textOf(file))).sort();
    expect(using(/\buseUserActs\b/)).toEqual(["plugins/useRunPlugin.ts", "settings/userActs.ts", "skills/SkillsSection.tsx"]);
    expect(using(/\buseRunPlugin\b/)).toEqual(["plugins/PerTool.tsx", "plugins/PluginPage.tsx", "plugins/parts.tsx", "plugins/useRunPlugin.ts"]);
    // What such a save writes is what the user typed, or was shown in the editor: nobody else fills either.
    expect(using(/\beditFile\(/)).toEqual(["studio/CodeWorkspace.tsx", "studio/studioStore.ts"]);
    expect(using(/\bkeepUnsavedSkill\(/)).toEqual(["skills/SkillsSection.tsx"]);
  });

  it("has only the person's own launches stop to ask", () => {
    // An agent's start, a mission's, the Decider's, an Undo and a wake go without what waits: none of them asks.
    const using = (name: RegExp) => [...files].filter((file) => name.test(textOf(file))).sort();
    expect(using(/\baskBeforeStart\(/)).toEqual(["agents/personStart.ts"]);
    // The gate asks for a chat the person starts in the Chat view: what its page launches is always theirs.
    expect(using(/\bpersonMayStart\(/)).toEqual([
      "agents/groups.ts",
      "agents/launchAgent.ts",
      "agents/personStart.ts",
      "agents/terminals.ts",
      "engine/clientGate.ts",
      "engine/placeChat.ts",
      "engine/undecided.ts",
      "fleet/fleets.ts",
      "nodes/terminal/restartByHand.ts",
      "suggestions/analyst.ts",
    ]);
    // A Resume or a Restart asks at the person's own presses: the terminal's menu and the palette, its card, "Resume all", after a folder
    // move or a changed launch setting, a Fleet's "Try again", and one from their browser. The restarts those make by themselves ask nothing.
    expect(using(/\b(restartByHand|mayRestart)\(/)).toEqual([
      "agents/ResumeAllToast.tsx",
      "canvas/folderMove.ts",
      "canvas/launchRestart.ts",
      "commands/catalog/current.ts",
      "leader/acts/life.ts",
      "nodes/fleet/ToolsUnavailable.tsx",
      "nodes/terminal/ResumeCard.tsx",
      "nodes/terminal/restartByHand.ts",
      "plugins/pluginRestart.ts",
    ]);
    // A chat asks before the person's own message alone: what an agent hands it says so. The gate of the Chat view's client
    // is the person's too: only the page framed in the app reaches it.
    expect(using(/\bpersonSendsOn\(/)).toEqual(["engine/chatSession.ts", "engine/clientGate.ts", "engine/undecided.ts"]);
    for (const file of ["autonomy/decider.ts", "engine/together/lines.ts", "engine/together/spawnChat.ts"]) {
      for (const [call] of textOf(file).matchAll(/\bsendChatLine\([^;]*;/g)) expect(call, file).toContain('by: "agent"');
    }
    // Every other sender is the person's press (Yes or No on a question a reply ends on is one, on the card or in the Chat view), but a loop, which says that nobody is there.
    expect(using(/\bsendChat\(/)).toEqual(["chat/beside/changes/useChanges.ts", "chat/client/asks.ts", "chat/useChatShown.ts", "commands/catalog/current.ts", "engine/chatSession.ts", "engine/planAnswer.ts"]);
    // The yes to a plan is the press on its card, the chat card's or the Chat view page's: no other place gives it. The
    // page's comes through the bridge, which hears the page framed in the app alone, and gives no more than a card would.
    expect(using(/from "[^"]*\/planAnswer"/)).toEqual(["chat/client/plans.ts", "chat/useChatShown.ts"]);
    expect(using(/\banswerPlan\(/)).toEqual(["chat/client/bridge.ts", "chat/client/plans.ts"]);
    // The harness analyst's brief goes at the person's click ("Improve the harness"), after a confirm: their word.
    // The command bar's line on a canvas with no agent starts one on it: the person's Enter, as `broadcast.ts` sends it.
    expect(using(/\bsendChatLine\(/)).toEqual(["agents/broadcast.ts", "agents/newAgentWith.ts", "autonomy/decider.ts", "engine/chatSession.ts", "engine/together/lines.ts", "engine/together/spawnChat.ts", "suggestions/analyst.ts"]);
    expect(using(/\bsendToAgents\(/)).toEqual(["agents/broadcast.ts", "kanban/dropOnTerminal.ts", "loops/live.ts", "review/ReviewPanel.tsx"]);
    // `mission/events.ts` has another of this name: an agent's line.
    expect(using(/import \{[^}]*\bsendCommand\b[^}]*\} from "(@\/agents|\.)\/broadcast"/)).toEqual(["agents/CommandInput.tsx", "mission/goalStore.ts"]);
    expect(textOf("loops/live.ts")).toContain("{ unattended: true }");
    // What an agent opens goes by these, which ask nothing.
    for (const file of ["agents/spawn.ts", "engine/together/spawnChat.ts", "autonomy/decider.ts", "mission/manager.ts", "nodes/terminal/session.ts"]) {
      expect(textOf(file), file).not.toMatch(/\b(launchAgent|addAgentToGroup|duplicateTerminal|addChat|placeChatOf|addFleet)\(/);
    }
    // A mission's team comes by the one function that serves both: with its staffing, it asks nothing.
    expect(textOf("agents/groups.ts")).toContain("!staffing && !(await personMayStart(");
  });

  it("gives Settings the plain acts unless the app's root says otherwise", () => {
    // Settings is reached from the tools: what it finds by itself must approve nothing.
    expect(textOf("settings/userActs.ts")).toContain("createContext<UserActs>({ writeSkill: writeProjectSkill, copySkill: copyProjectSkill, runPlugin: runPluginAction })");
    for (const context of ["UserActs", "SetupActs"]) {
      const giving = [...files].filter((file) => textOf(file).includes(`<${context} value=`));
      expect(giving, context).toEqual(["App.tsx"]);
    }
    expect(textOf("library/setup/acts.ts")).toContain("createContext<SetupActs | null>(null)");
  });
});
