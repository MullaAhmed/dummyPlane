import { expect, it } from "vitest";
import { readSource } from "@/theme/cssBlocks";

// Every element under a variable that changes is styled anew: 11,000 on a real canvas, 200 ms at each opening of the
// Agents panel while the project's view published the lane's room, which nothing read.
it("writes no variable on the project's view, which holds the canvas", () => {
  const source = readSource("shell/ProjectView.tsx");
  // Docked is an attribute of it, and the dock's measures are on the rail and the frame themselves.
  expect(source).toContain('<div data-docked={chat.open ? "chat" : ready && canvas && !settingsOpen ? undefined : ""} className="dp-ambient relative h-screen w-screen overflow-hidden">');
  expect(source).toContain('querySelector<HTMLElement>("[data-waiting-place]")');
});

// Asked with :has() on a node, a rule restyles all the node holds at each change inside it: 1,211 elements for each
// letter typed in a chat. NodeHost marks what the stylesheet needs to know (data-covered).
it("asks no node on the canvas what it holds", () => {
  expect(readSource("index.css")).not.toMatch(/\[data-(node-id|terminal|chat|kanban)\][^\s,{]*:has\(/);
});
