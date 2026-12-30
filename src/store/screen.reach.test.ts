import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

// It reads the whole source tree: slow under the load of the full suite.
vi.setConfig({ testTimeout: 90_000 });

/*
 * An agent, a card or a canvas may be of a project the window does not show: a chat page lists every project's, and the
 * Agents panel acts on them. Code that takes "the open project" for theirs acts in the wrong folder, with the wrong
 * project's rules. So what the window shows is asked in one place, `./screen`, by the files named here with their reason.
 * New code that has an id asks `./places` (`projectIdOf`, `workspaceOf`, `workspaceFolder`), and is not added here.
 */
const MAY_ASK: Record<string, string> = {
  "agentPresets/launch.ts": "the project on screen when no canvas is named",
  "agentPresets/launchPreset.ts": "the person starts an agent on the canvas in front",
  "agents/agentChanges.ts": "whether the person sees the change already",
  "agents/arrivals.ts": "whether the newcomer is in sight, else a notice",
  "agents/ConversationPicker.tsx": "the person opens one on the canvas in front",
  "agents/foldWatch.ts": "folds the groups drawn in front",
  "agents/followWaiting.ts": "whether the view may move to who waits",
  "agents/groupHolding.ts": "reads the drawn canvas or the stored one",
  "agents/GroupMenu.tsx": "the menu of a group in front",
  "agents/groups.ts": "the person's new group on the canvas in front",
  "agents/hooksNotice.ts": "one notice as a project opens",
  "agents/installAgent.ts": "an install's terminal goes on the canvas in front",
  "agents/laneCover.ts": "what the panels cover of the canvas in front",
  "agents/launchAgent.ts": "the person starts an agent on the canvas in front",
  "agents/launchFolder.ts": "the folder menu of the open project",
  "agents/naming.ts": "reads the drawn canvas or the stored one",
  "agents/panelFold.ts": "whether the panel stands over a canvas",
  "agents/PlacementGhost.tsx": "the person places on the canvas in front",
  "agents/quickActions.ts": "the person's quick actions on the canvas in front",
  "agents/sceneAccess.ts": "the drawn scene or the stored one, by the canvas's id",
  "agents/sceneView.ts": "what is in sight",
  "agents/selectionGroup.ts": "the selection of the canvas in front",
  "agents/waitingAgents.ts": "the open project's own count of who waits",
  "agents/waitingElsewhere.ts": "tells the other projects from the open one",
  "agents/elsewhere/standing.ts": "whether the list of projects is read",
  "canvas/canvasOnScreen.ts": "brings a canvas in front",
  "canvas/framesOf.ts": "the drawn frames or the stored ones, by the canvas's id",
  "chat/chatViewStore.ts": "a chat of another project is shown while the project it was asked from stays",
  "chat/client/bridge.ts": "a closed chat whose folder no project has any more",
  "chat/client/chatMenu.ts": "whether the chat's canvas is in front, so that a quick note stays in the view or goes to its card",
  "chat/client/newKinds.ts": "the person's new chat of the open project, by its presets",
  "chat/client/place.ts": "the page's place is that of the project the view was left on",
  "chat/client/show.ts": "a link the person opened, with no card yet",
  "chat/client/worktreeDraft.ts": "whether the view the person asked from is still what they look at",
  "chat/closeCards.ts": "the drawn canvas or the stored one, by the card's canvas",
  "chat/list/useChatList.ts": "the open project's own list: a new chat on the canvas in front",
  "chat/terminal/AddToChatMenu.tsx": "the chats of the canvas in front",
  "engine/archivedCards.ts": "reads the open project's canvases whole, and the others' by their rows",
  "engine/cardsAnywhere.ts": "a new card goes on the canvas in front when it is of the chat's own project",
  "engine/openProject.ts": "the project on screen is in the Chat view's list before its first chat",
  "engine/openThread.ts": "reads the open project's canvases whole, and the others' by their rows",
  "engine/placeChat.ts": "the person places a chat on the canvas in front",
  "fleet/fleets.ts": "the person's new Fleet on the canvas in front",
  "fleetTypes/choice.ts": "the types offered on the canvas in front",
  "kanban/place.ts": "the person places a board on the canvas in front",
  "links/openLink.ts": "a link the person opened, with no card yet",
  "loops/live.ts": "a loop saved before loops had a project",
  "mission/leftovers.ts": "the drawn canvas or the stored one",
  "mission/missionToasts.ts": "whether the person sees the mission already",
  "mission/store.ts": "whether the Fleet's canvas is drawn",
  "nodes/output/outputTabs.ts": "the tabs of the window",
  "nodes/terminal/askRoom.ts": "a card grows on the drawn canvas alone",
  "nodes/terminal/minimize.ts": "the drawn canvas or the stored one, by the terminal's canvas",
  "notifications/go.ts": "whether another project must open first",
  "notifications/reachAgent.ts": "whether the agent is in the open project",
  "notifications/seen.ts": "what the person has seen",
  "notifications/store.ts": "a notice that names nothing is about what is in front",
  "plugins/pluginRestart.ts": "a plugin changed for the open project alone",
  "shell/workspaceActions.ts": "whether a canvas opened again is in the window",
  "suggestions/analyst.ts": "the person starts the review on the canvas in front",
  "widget/sync.ts": "the corner widget tells the open project from the others",
  "worktrees/fresh/freshChat.ts": "the person starts a chat on the canvas in front",
};

/** The window itself: its bars, its pages and its commands, whose every read is of what it shows. The stores are where the answer is kept. */
const WINDOW = /^(app|commands|home|libraryPage|radial|settings|shell|store|studio|usagePage)\/|^App\.tsx$/;

/** What does something to a store, or reads the list of all projects: no question about the screen. */
const NOT_A_READ =
  /^\s*\.(select|setFolder|setPantheon|ensurePantheon|rename|openOutput|titleOutput|remove|create|load|hold|letGo|openCode|openNotes|openSettings|move|close|reopen|removeClosed|projects|open|refresh|relocate|goHome|add|init)\b/;

const SRC = resolve(__dirname, "..");
const files = readdirSync(SRC, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.(test|stories)\.tsx?$/.test(entry.name))
  .map((entry) => relative(SRC, join(entry.parentPath, entry.name)).replace(/\\/g, "/"));
const textOf = (file: string) => readFileSync(join(SRC, file), "utf8");

/** Whether `text` reads the open project or its canvases straight from the stores. */
const readsStores = (text: string) => [...text.matchAll(/\b(?:workspacesStore|projectsStore)\s*\.getState\(\)/g)].some((found) => !NOT_A_READ.test(text.slice(found.index + found[0].length)));

describe("what the window shows", () => {
  it("is asked of `./screen`, never of the stores, outside the window's own code", () => {
    const straight = files.filter((file) => !WINDOW.test(file) && readsStores(textOf(file)));
    expect(straight, "ask @/store/places with the agent's or the canvas's id; @/store/screen only for what is about the screen").toEqual([]);
  });

  it("is asked by the files listed here alone, each with its reason", () => {
    const asking = files.filter((file) => file !== "store/workspaceFolder.ts" && /from "(@\/store|\.)\/screen"/.test(textOf(file)));
    // One more here is a new question to the screen; one less, a line to take off the list.
    expect(asking.sort()).toEqual(Object.keys(MAY_ASK).sort());
  });

  it("is not asked by the gate, the tools, nor what stops, restarts, closes or writes to an agent", () => {
    const blind = files.filter((file) => /^(mcp|autonomy|loops\/(?!live))|^engine\/(clientGate|chatSession|conversations|clientRoots)\.ts$|^agents\/(broadcast|closeAnywhere|terminals|nodeRemoval|personStart|agentLinks|boardLinks)\.ts$|^nodes\/terminal\/(registry|restartByHand|session)\.ts$|^kanban\/github\.ts$/.test(file));
    expect(blind.length).toBeGreaterThan(40);
    expect(blind.filter((file) => file in MAY_ASK)).toEqual([]);
  });

  it("tells a read from what is none", () => {
    expect(readsStores("workspacesStore.getState().activeId")).toBe(true);
    expect(readsStores("const { workspaces } = workspacesStore\n  .getState();")).toBe(true);
    expect(readsStores("projectsStore.getState().view")).toBe(true);
    expect(readsStores("void workspacesStore\n  .getState()\n  .openNotes()")).toBe(false);
    expect(readsStores("projectsStore.getState().projects.find(byId)")).toBe(false);
  });
});
