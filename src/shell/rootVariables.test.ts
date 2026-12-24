import { expect, it } from "vitest";
import { readSource } from "@/theme/cssBlocks";

// Every element under a variable that changes is styled anew: 11,000 on a real canvas, 200 ms at each opening of the
// Agents panel while the project's view published the lane's room, which nothing read.
it("writes no variable on the project's view, which holds the canvas", () => {
  const source = readSource("shell/ProjectView.tsx");
  expect(source).toContain('<div className="dp-ambient relative h-screen w-screen overflow-hidden">');
  expect(source).toContain('querySelector<HTMLElement>("[data-waiting-place]")');
});
