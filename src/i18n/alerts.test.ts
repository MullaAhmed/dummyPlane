import { describe, expect, it } from "vitest";
import { accountsMessages } from "@/accounts/messages";
import { agentsMessages } from "@/agents/messages";
import { appMessages } from "@/app/messages";
import { canvasMessages } from "@/canvas/messages";
import { commandsMessages } from "@/commands/messages";
import { fleetMessages } from "@/fleet/messages";
import { gitMessages } from "@/git/messages";
import { homeMessages } from "@/home/messages";
import { kanbanMessages } from "@/kanban/messages";
import { loopsMessages } from "@/loops/messages";
import { memoryMessages } from "@/memory/messages";
import { missionMessages } from "@/mission/messages";
import { nodesMessages } from "@/nodes/messages";
import { noteMessages } from "@/nodes/note/messages";
import { outputMessages } from "@/nodes/output/messages";
import { notesMessages } from "@/notes/messages";
import { presetsMessages } from "@/presets/messages";
import { reviewMessages } from "@/review/messages";
import { shellMessages } from "@/shell/messages";
import { usagePageMessages } from "@/usagePage/messages";
import { storeMessages } from "@/store/messages";
import { studioMessages } from "@/studio/messages";
import { messages } from "./index";

const agents = messages(agentsMessages);
const app = messages(appMessages);
const shell = messages(shellMessages);
const home = messages(homeMessages);
const commands = messages(commandsMessages);

/** Every error toast's title and next-step line rewritten for the Alerts rules: what failed, in the app's words. */
const TITLES: [string, string][] = [
  [messages(accountsMessages).failed, "Could not change the Claude accounts"],
  [agents.launchFailed, "Could not start the agent"],
  [agents.fleetFailed, "Could not create the Fleet"],
  [agents.settingNotSaved, "Could not save the setting"],
  [agents.launchFolder.saveFailed, "Could not save the folder to start in"],
  [agents.install.terminalFailed, "Could not open the install terminal"],
  [agents.remote.notChanged(true), "Could not turn on Remote Control"],
  [agents.remote.notChanged(false), "Could not turn off Remote Control"],
  [agents.remote.failedFor("Batman", true), "Could not turn on Remote Control for Batman"],
  [app.settingNotSaved, "Could not save the setting"],
  [app.updateCheckFailed, "Could not check for updates"],
  [app.resetList.loops, "Your loops were unreadable"],
  [app.resetList.presets, "Your team presets were unreadable"],
  [app.resetList.history, "A project's command history was unreadable"],
  [app.resetList.folders, "A project's recent folders were unreadable"],
  [app.resetList.notifications, "Your notification history was unreadable"],
  [app.resetList.order, "A project's tab order was unreadable"],
  [app.resetList.levels, "Your model router levels were unreadable"],
  [app.resetList.other, "A saved setting was unreadable"],
  [app.resetList.some.loops, "Some of your loops were unreadable"],
  [app.resetList.some.presets, "Some team presets were unreadable"],
  [app.resetList.some.history, "Part of a command history was unreadable"],
  [app.resetList.some.folders, "Some recent folders were unreadable"],
  [app.resetList.some.levels, "Some model router levels were unreadable"],
  [app.resetList.some.order, "Part of a tab order was unreadable"],
  [app.startFailed, "dummyPlane could not start"],
  [messages(canvasMessages).saveFailed, "Could not save the canvas"],
  [messages(canvasMessages).imagesNotSaved, "Could not save the canvas images"],
  [messages(canvasMessages).selection.pickFolderFailed, "Could not open the folder picker"],
  [commands.failed("Overview"), "Could not run “Overview”"],
  [commands.failedLike["terminal.duplicate"]!, "Could not duplicate the agent"],
  [commands.failedLike["workspace.new"]!, "Could not create the canvas"],
  [commands.failedLike["workspace.delete"]!, "Could not delete the canvas"],
  [commands.failedLike["group.linkFleet"]!, "Could not create the Fleet"],
  [commands.goTo.openFailed, "Could not open the project"],
  [commands.goTo.openFileFailed, "Could not open the file"],
  [messages(fleetMessages).agent.notSaved, "Could not save the Fleet's agent"],
  [home.addFailed, "Could not add the project"],
  [home.start.agentsFailed, "Could not look for the installed agents"],
  [home.noAgent.openFailed, "Could not open the project"],
  [home.noAgent.recheckFailed, "Could not check the agents again"],
  [home.card.openFailed, "Could not open the project"],
  [home.card.renameFailed, "Could not rename the project"],
  [home.card.changeFailed, "Could not change the project's folder"],
  [home.card.removeFailed, "Could not remove the project"],
  [messages(kanbanMessages).placeFailed, "Could not create the board"],
  [messages(kanbanMessages).github.failed, "Could not reach GitHub"],
  [messages(loopsMessages).dialog.failed, "Could not change the loops"],
  [messages(missionMessages).overnight.linearFailed, "Linear's sign-in did not finish"],
  [messages(missionMessages).cleanFailed, "Could not clean up the mission"],
  [messages(nodesMessages).terminal.duplicateFailed, "Could not duplicate the agent"],
  [messages(noteMessages).addFailed, "Could not add the note"],
  [messages(outputMessages).copyFailed, "Could not copy to the clipboard"],
  [messages(memoryMessages).openFailed, "Could not open the memory"],
  [messages(presetsMessages).toast.failed, "Could not change the presets"],
  [messages(storeMessages).saveFailed, "Could not save your last change"],
  [messages(studioMessages).saveFailed("src/a.ts"), "Could not save src/a.ts"],
  [shell.scene.exportFailed, "Could not export the scene"],
  [shell.scene.importFailed, "Could not import the scene"],
  [shell.tabs.renameFailed, "Could not rename the canvas"],
  [shell.tabs.deleteFailed, "Could not delete the canvas"],
  [shell.tabs.createFailed, "Could not create the canvas"],
  [shell.tabs.folderFailed, "Could not change the canvas's folder"],
  [shell.window.minimizeFailed, "Could not minimize the window"],
  [shell.window.restoreFailed, "Could not restore the window"],
  [shell.window.maximizeFailed, "Could not maximize the window"],
  [shell.window.closeFailed, "Could not close the window"],
  [shell.projectPicker.openFailed, "Could not open the project"],
  [shell.projectView.loadFailed, "Could not load the tabs"],
];

/** What to do next, under a title, where the app knows it. */
const NEXT: [string, string][] = [
  [agents.launchNext, "Check it is installed and its folder exists"],
  [agents.settingForNow, "It applies until dummyPlane restarts"],
  [app.settingForNow, "It applies until dummyPlane restarts"],
  [app.updateCheckNext, "Try again once you are online"],
  [app.resetList.keptEmpty, "Starting empty; the old text is kept in settings"],
  [app.resetList.keptAgain, "Starting again; the old text is kept in settings"],
  [app.resetList.keptOut, "Left out; the old text is kept in settings"],
  [messages(fleetMessages).agent.forNow, "It applies until dummyPlane restarts"],
  [messages(studioMessages).saveNext, "Your changes stay in the tab: save again"],
];

/** The problems shown inside panels (InlineProblem): a title in the app's words and a next step, as a toast's. */
const git = messages(gitMessages).problem;
const review = messages(reviewMessages).problem;
const studio = messages(studioMessages);
const loops = messages(loopsMessages).dialog;
const INLINE: [string, string][] = [
  [git.rejected("origin/main"), "Push refused: origin/main has commits this branch does not have"],
  [git.rejectedNext, "Pull them in, then push again"],
  [git.push("origin/main"), "Could not push to origin/main"],
  [git.pushNext, "Push from a terminal here to see what git asks for"],
  [git.overwritten("side"), "Could not switch to side: your uncommitted changes would be overwritten"],
  [git.overwrittenNext, "Commit or discard them first, then switch"],
  [git.switch("side"), "Could not switch to side"],
  [git.switchNext, "The branch did not change: refresh, then try again"],
  [git.commit, "Could not commit"],
  [git.commitNext, "Your message and choices are kept: fix what git says, then commit again"],
  [git.identity, "Git does not know who you are"],
  [git.identityNext, "Set user.name and user.email with git config in a terminal"],
  [git.discard("src/a.ts"), "Could not discard src/a.ts"],
  [git.discardNext, "Look at the file again, then discard it again"],
  [git.branches, "Could not list the branches"],
  [git.branchesNext, "Refresh, then open the menu again"],
  [git.read, "Could not read the repository"],
  [git.diff("src/a.ts"), "Could not read the diff of src/a.ts"],
  [git.history, "Could not read the history"],
  [git.readNext, "Refresh to read it again"],
  [git.notRepo, "This folder is not a git repository"],
  [git.notRepoNext, "Run git init in a terminal here, then refresh"],
  [git.locked, "Another git command is using this repository"],
  [git.lockedNext, "Wait for it to finish, then try again"],
  [git.terminal, "Open a terminal here"],
  [review.changes, "Could not read the changes"],
  [review.diff("src/a.ts"), "Could not read the diff of src/a.ts"],
  [review.files, "Could not list the files"],
  [review.file("README.md"), "Could not read README.md"],
  [review.next, "Refresh to read it again"],
  [review.notRepo, "This folder is not a git repository"],
  [review.notRepoNext, "Run git init in a terminal here, or start the agent in a repository"],
  [studio.treeFailed, "Could not read the project's files"],
  [studio.treeNext, "Refresh the tree to read them again"],
  [studio.readFailed("logo.png"), "Could not open logo.png"],
  [studio.readNext, "Open it in another editor, or pick another file"],
  [studio.reloadFailed("src/a.ts"), "Could not read src/a.ts again from the disk"],
  [studio.reloadNext, "Your version stays in the tab: try again, or keep it"],
  [messages(canvasMessages).loadFailed, "Could not load this canvas"],
  [messages(canvasMessages).loadNext, "Try again, or open another canvas"],
  [messages(canvasMessages).selection.listFailed, "Could not read the list"],
  [messages(canvasMessages).selection.listNext, "Check that the folder can be read, then try again"],
  [messages(nodesMessages).file.readFailed, "Could not read the file"],
  [messages(nodesMessages).file.readNext, "Refresh to read it again"],
  [shell.troubleshoot.failed, "Could not run the diagnostics"],
  [shell.troubleshoot.failedNext, "Check again, or report the problem if it keeps failing"],
  [messages(missionMessages).overnight.checkFailed, "The project could not be checked"],
  [messages(missionMessages).overnight.checkNext, "Check that git and gh run in a terminal, then try again"],
  [messages(notesMessages).listFailed, "Could not read the notes"],
  [messages(notesMessages).listNext, "Check that .dummyplane/notes can be read, then refresh"],
  [messages(notesMessages).createFailed("auth"), "Could not create the note auth"],
  [messages(notesMessages).createNext, "Check that .dummyplane/notes can be written, then try again"],
  [messages(notesMessages).group.readFailed, "Could not read the project's notes"],
  [messages(notesMessages).group.readNext, "Check that .dummyplane/notes can be read, then try again"],
  [messages(usagePageMessages).detail.agentsFailed, "Could not read Claude's sessions"],
  [messages(usagePageMessages).detail.agentsNext, "Check that Claude's folder can be read, then try again"],
  [messages(usagePageMessages).spending.failed, "Could not count what was used"],
  [messages(usagePageMessages).spending.failedNext, "The engine that counts it did not answer"],
  [loops.problem.noTargets, "Stopped: none of its agents is running"],
  [loops.problemNext.noTargets, "Restart one of its agents, or edit the loop to pick others"],
  [loops.problem.noAgents, "Stopped: its targets are shells, not agents"],
  [loops.problem.noAgent, "Off: none of its targets is an agent"],
  [loops.problemNext.noAgent, "Edit the loop to choose agents"],
];

describe("problems inside panels in the app's voice, as toasts (docs/design-system.md, Alerts)", () => {
  it("says what failed, then what to do next, each in a sentence of its own", () => {
    for (const [actual, expected] of INLINE) expect(actual).toBe(expected);
  });

  it("keeps them short and calm, and never sends the person to a git command the app does not have as if it had it", () => {
    for (const [text] of INLINE) {
      expect(text, text).not.toMatch(/!|\.$|Error:|os error|\$\{|git pull|git fetch/);
      expect(text.length, text).toBeLessThanOrEqual(80);
    }
  });
});

describe("error toasts in the app's voice (docs/design-system.md, Alerts)", () => {
  it("says what failed in a plain sentence of its own", () => {
    for (const [actual, expected] of TITLES) expect(actual).toBe(expected);
  });

  it("says what to do next in one short sentence", () => {
    for (const [actual, expected] of NEXT) expect(actual).toBe(expected);
  });

  it("keeps them short and calm: no exclamation mark, no trailing period, no error class or code", () => {
    for (const [text] of [...TITLES, ...NEXT]) {
      expect(text, text).not.toMatch(/!|\.$|Error:|os error|\$\{/);
      expect(text.length, text).toBeLessThanOrEqual(80);
    }
  });

  it("titles every Windows notification with the agent and its state, the finish's format", () => {
    expect(shell.notification.title("Batman", shell.notification.waiting)).toBe("Batman · Waiting");
    expect(shell.notification.title("Batman", shell.finishAlert.states.done)).toBe("Batman · Done");
    // The state table's words: Done only for an agent that reported, Ready for one whose turn ended without a report.
    expect(shell.notification.title("Batman", shell.finishAlert.states.blocked)).toBe("Batman · Blocked");
    expect(shell.notification.title("Batman", shell.finishAlert.states.failed)).toBe("Batman · Failed");
    expect(shell.notification.title("Batman", shell.finishAlert.states.finished)).toBe("Batman · Ready");
    expect(shell.notification.question).toBe("Has a question for you");
    // A Fleet's decision is a wait too, in fixed lines: no mission, branch or folder on the lock screen.
    expect(shell.notification.decision).toEqual({
      plan: "Has a plan for your go-ahead",
      changes: "Proposes changes to the waiting tasks",
      land: "Asks to land its mission",
      leftovers: "Asks to clean up leftovers",
      gate: "Waits for you to open its next phase",
      blocked: "Reported blocked and needs your answer",
    });
    // A team member that reported blocked says Blocked in the title, what its report says, and has a fixed line too.
    expect(shell.notification.title("Aquaman", shell.notification.blocked)).toBe("Aquaman · Blocked");
    expect(shell.waitingNotice.decision.blocked("Aquaman")).toBe("Aquaman is blocked");
    expect(shell.waitingNotice.decision.plan("Atlas")).toBe("Atlas has a plan for you");
    expect(shell.waitingNotice.decision.changes("Atlas")).toBe("Atlas proposes changes");
    expect(shell.waitingNotice.decision.land("Atlas")).toBe(shell.waitingNotice.question("Atlas"));
    expect(shell.waitingNotice.decision.leftovers("Atlas")).toBe(shell.waitingNotice.question("Atlas"));
    expect(shell.waitingNotice.decision.gate("Atlas")).toBe("Atlas asks to open the next phase");
    // The notice in the window keeps its own line, which names the agent.
    expect(shell.waitingNotice.question("Batman")).toBe("Batman is waiting for you");
  });

  it("tells a board done with its count of cards, one card in words of one, and Show to go to it", () => {
    expect(shell.boardDoneAlert.title).toBe("Board done");
    expect(shell.boardDoneAlert.finished(4)).toBe("All 4 cards finished");
    expect(shell.boardDoneAlert.finished(1)).toBe("Its one card finished");
    expect(shell.boardDoneAlert.show).toBe("Show");
  });
});
