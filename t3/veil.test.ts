// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { watchVeil } from "./veil";

const heard = () => new Promise((resolve) => setTimeout(resolve));
/** What floats, as the page draws it: a portal of its body. */
function portal(slot: string) {
  const at = document.createElement("div");
  at.innerHTML = `<div data-slot="${slot}"></div>`;
  document.body.append(at);
  return { at, part: at.firstElementChild as HTMLElement };
}

describe("a dialog open in the page", () => {
  let said: number[] = [];
  let stop = () => {};
  beforeEach(() => {
    document.body.innerHTML = '<div id="root"></div>';
    said = [];
    stop = watchVeil(document, (veils) => said.push(veils));
  });
  afterEach(() => stop());

  it("is told once, and told gone as soon as it starts to leave", async () => {
    const { at, part } = portal("alert-dialog-backdrop");
    await heard();
    expect(said).toEqual([1]);
    part.setAttribute("data-ending-style", "");
    await heard();
    expect(said).toEqual([1, 0]);
    at.remove();
    await heard();
    expect(said).toEqual([1, 0]);
  });

  it("is counted with the one it was opened over", async () => {
    portal("dialog-backdrop");
    await heard();
    const over = portal("alert-dialog-backdrop");
    await heard();
    over.at.remove();
    await heard();
    expect(said).toEqual([1, 2, 1]);
  });

  it("is no menu, no hint, and not the search, which has no veil", async () => {
    for (const slot of ["menu-popup", "tooltip-popup", "command-dialog-backdrop"]) portal(slot);
    await heard();
    expect(said).toEqual([]);
  });
});
