// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { drawAgentRows, rowsFound, type OtherRow } from "./agentRows";

const row = (id: string, extra: Partial<OtherRow> = {}): OtherRow => ({ id, name: id, cli: "Codex", mark: "<svg></svg>", state: "Ready", tone: "ready", dot: "idle", ...extra });
const words = { title: "On the canvas", chats: "Chats", elsewhere: "Runs on your PC: open it in dummyPlane there" };
const rows = [row("Gambit", { cli: "Gemini", parent: "Rogue" }), row("Fleet", { doing: "Invoices" }), row("Rogue", { state: "Waiting", tone: "waiting", dot: "waiting" })];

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
    expect(rogue.innerHTML).toContain("text-warning-foreground");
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

describe("a canvas agent's row is drawn as a chat's", () => {
  const draw = (rows: readonly OtherRow[], query = "", chats?: boolean) => {
    const at = document.createElement("div");
    drawAgentRows(at, rows, query, words, null, chats);
    return at;
  };
  /** The headings and rows, in the order they stand. */
  const shown = (at: HTMLElement) => [...at.children].map((one) => (one.tagName === "UL" ? "rows" : one.textContent));

  it("starts with the state's dot, the mark, the name, and ends with the word; the task under it", () => {
    const [button] = draw([row("Rogue", { doing: "Docs check", state: "Working", dot: "working" })]).querySelectorAll("button");
    const [top, under] = button!.children;
    const [dot, mark, name, state] = top!.children;
    expect(dot!.hasAttribute("data-dp-dot")).toBe(true);
    expect(dot!.className).toContain("dp-state dp-state-working");
    expect(mark!.querySelector("svg")).not.toBeNull();
    expect([name!.textContent, state!.textContent, under!.textContent]).toEqual(["Rogue", "Working", "Docs check"]);
    // From the name's left edge.
    expect(under!.className).toContain("ps-10");
  });

  it("has one dot, and none beside the word", () => {
    for (const button of draw(rows).querySelectorAll("button")) {
      expect(button.querySelectorAll(".dp-state")).toHaveLength(1);
      expect(button.firstElementChild!.lastElementChild!.className).not.toContain("dp-state");
    }
  });

  it("names its project only when it is of another than the one open", () => {
    const at = draw([row("Rogue", { doing: "Docs" }), row("Robin", { doing: "Landing page", project: "example-site" })]);
    expect([...at.querySelectorAll("button")].map((one) => one.children[1]!.textContent)).toEqual(["Docs", "Landing pageexample-site"]);
  });

  it('puts "Chats" under its rows where chats are listed, and nowhere else', () => {
    expect(shown(draw(rows))).toEqual(["On the canvas", "rows", "Chats"]);
    // A search that finds no chat.
    expect(shown(draw(rows, "gem", false))).toEqual(["On the canvas", "rows"]);
    // No canvas agent above, or none the search finds.
    expect(shown(draw([]))).toEqual([]);
    expect(shown(draw(rows, "nobody", true))).toEqual([]);
  });

  it("is drawn again when the chats under it come or go", () => {
    const at = document.createElement("div");
    drawAgentRows(at, rows, "", words, null, true);
    drawAgentRows(at, rows, "", words, null, false);
    expect(shown(at)).toEqual(["On the canvas", "rows"]);
  });
});
