import { expect, it } from "vitest";
import { canvasMessages } from "@/canvas/messages";
import { catalogMessages } from "@/commands/catalog/messages";
import { agentsMessages } from "@/agents/messages";
import { notesMessages } from "@/notes/messages";
import { presetsMessages } from "@/presets/messages";
import { shellMessages } from "@/shell/messages";
import { usagePageMessages } from "@/usagePage/messages";
import { studioMessages } from "@/studio/messages";
import { messages } from "./index";

it("Code studio", () => {
  expect(messages(studioMessages).save).toBe("Save (Ctrl+S)");
  expect(messages(studioMessages).unsaved.title("a.ts")).toBe("Save a.ts?");
});

it("Notes", () => {
  expect([1, 4].map((n) => messages(notesMessages).searchPlaceholder(n))).toEqual(["Search 1 note", "Search 4 notes"]);
  expect(messages(notesMessages).tabGraph).toBe("Graph");
});

it("Team presets", () => {
  expect([1, 3].map((n) => messages(presetsMessages).deploy("Dev HQ", n))).toEqual(["Deploy team: Dev HQ (1 agent)", "Deploy team: Dev HQ (3 agents)"]);
  expect(messages(presetsMessages).save).toBe("Save the team as a preset");
});

it("Agent install", () => {
  expect(messages(agentsMessages).install.installAgent("Codex")).toBe("Install Codex");
  expect(messages(agentsMessages).install.installed("Codex")).toBe("Codex is installed");
});

it("The notice of an agent that waits", () => {
  expect(messages(shellMessages).waitingNotice.question("Batman")).toBe("Batman is waiting for you");
  expect([1, 3].map((n) => messages(shellMessages).waitingNotice.others(n))).toEqual(["+ 1 more", "+ 3 more"]);
});

it("Group folding and tab moves", () => {
  expect(messages(catalogMessages).foldGroup).toBe("Fold the group");
  expect(messages(catalogMessages).unfoldGroup).toBe("Unfold the group");
  expect(messages(canvasMessages).foldGroup).toBe("Fold the group");
  expect(messages(agentsMessages).foldWaiting).toBe("The group is still starting");
  expect(messages(shellMessages).tabs.moveLeft).toBe("Move left");
});

it("Usage", () => {
  expect([1, 3].map((n) => messages(usagePageMessages).detail.since(n))).toEqual(["Terminals since dummyPlane opened · 1 session", "Terminals since dummyPlane opened · 3 sessions"]);
});
