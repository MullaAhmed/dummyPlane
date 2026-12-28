// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { drawAgentRows, rowsFound, type OtherRow } from "./agentRows";

const row = (id: string, extra: Partial<OtherRow> = {}): OtherRow => ({ id, name: id, cli: "Codex", mark: "<svg></svg>", state: "Ready", tone: "ready", ...extra });
const words = { title: "On the canvas", elsewhere: "Runs on your PC: open it in dummyPlane there" };
const rows = [row("Gambit", { cli: "Gemini", parent: "Rogue" }), row("Fleet", { doing: "Invoices" }), row("Rogue", { state: "Waiting", tone: "waiting" })];

describe("the agents that are no chat, in the page's list", () => {
  it("stand as their family's tree, and a search finds them by name, CLI or work", () => {
    expect(rowsFound(rows, "").map((one) => one.id)).toEqual(["Fleet", "Rogue", "Gambit"]);
    expect(rowsFound(rows, "gem").map((one) => one.id)).toEqual(["Gambit"]);
    expect(rowsFound(rows, " invoices ").map((one) => one.id)).toEqual(["Fleet"]);
    expect(rowsFound(rows, "nobody")).toEqual([]);
  });

  it("say their name, mark and state, colour a wait, and go to their card on a press", () => {
    const at = document.createElement("div");
    const press = vi.fn();
    drawAgentRows(at, rows, "", words, press);
    const rogue = at.querySelector<HTMLButtonElement>('[data-dp-agent="Rogue"]')!;
    expect(rogue.textContent).toBe("RogueWaiting");
    expect(rogue.querySelector("svg")).not.toBeNull();
    expect(rogue.innerHTML).toContain("text-amber-600");
    rogue.click();
    expect(press).toHaveBeenCalledWith("Rogue");
    // One button each: no chat action is offered.
    expect(at.querySelectorAll("button")).toHaveLength(3);
  });

  it("say where the agent is when pressed in a browser, and leave nothing when there is none", () => {
    const at = document.createElement("div");
    drawAgentRows(at, rows, "", words, null);
    at.querySelector("button")!.click();
    expect(at.querySelector('[role="status"]')!.textContent).toBe(words.elsewhere);
    drawAgentRows(at, [], "", words, null);
    expect(at.childElementCount).toBe(0);
  });
});
