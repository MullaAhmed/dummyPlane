// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { NoteReader } from "./NoteReader";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("writes bold at the heaviest weight the design system has, not the browser's", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<NoteReader text="A **bold** word" notes={[]} onOpen={() => {}} onCreate={() => {}} />));
  expect(host.querySelector("strong")!.classList.contains("font-semibold")).toBe(true);
  await act(async () => root.unmount());
});
