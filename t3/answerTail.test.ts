// @vitest-environment happy-dom
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ANSWER_HOLD_MS } from "../src/lib/answerHold";
import { answerTail } from "./answerTail";
import { applyEdits } from "./edits.mjs";

const read = (file: string) => readFileSync(join(__dirname, file), "utf8");

describe("the tail of an answer", () => {
  let tail: ReturnType<typeof answerTail>;
  /** What the page's timeline hears: whether each press on it is the tail of an answer. */
  let heard: boolean[];
  const press = (selector: string, at: number, x = 100) => {
    const event = new PointerEvent("pointerdown", { bubbles: true, clientX: x, clientY: 100 });
    Object.defineProperty(event, "timeStamp", { value: at });
    document.querySelector(selector)!.dispatchEvent(event);
  };
  beforeEach(() => {
    document.body.innerHTML = '<div id="list"><p>words</p></div><div data-v2-item-type="approval_request"><button id="allow"></button></div><div data-chat-composer-overlay="true"><button id="option"></button></div>';
    heard = [];
    tail = answerTail(document);
    document.querySelector("#list")!.addEventListener("pointerdown", (event) => heard.push(tail.isTail(event as PointerEvent)));
  });
  afterEach(() => tail.dispose());

  it("is the second press of a double click, which lands on the conversation once the card is gone", () => {
    press("#allow", 1000);
    press("p", 1150);
    press("#option", 5000);
    press("p", 5150);
    expect(heard).toEqual([true, true]);
  });

  it("is no press made later, elsewhere, or on the conversation to begin with", () => {
    press("p", 500);
    press("#allow", 1000);
    press("p", 1000 + ANSWER_HOLD_MS + 1);
    press("#allow", 5000);
    press("p", 5100, 300);
    expect(heard).toEqual([false, false, false]);
  });
});

describe("the page's patches", () => {
  const { patches, upstream } = JSON.parse(read("manifest.json")) as { patches: Record<string, { upstreamBlob: string; edits: [string, string][] }>; upstream: Record<string, string> };
  const patched = (name: string) => {
    const path = `apps/web/src/components/chat/${name}`;
    expect(patches[path]?.upstreamBlob).toBe(upstream[path]);
    const file = join(__dirname, "..", "vendor", "t3code", path);
    if (existsSync(file)) expect(applyEdits(readFileSync(file, "utf8"), patches[path].edits).ok).toBe(true);
    return patches[path].edits.map(([, to]) => to).join("\n");
  };

  it("leave the end followed when a press is the tail of an answer", () => {
    expect(patched("timelineViewport.ts")).toMatch(/if \(dpTail\.isTail\(event\)\) return;/);
  });

  it("stand what asks over the message field, and keep its room at the conversation's end, where the end is followed", () => {
    const timeline = patched("MessagesTimeline.tsx");
    expect(timeline).toContain("<DpApprovalDock");
    expect(timeline).toContain("style={{ height: dpAskRoom }}");
    // Drawn once: the conversation's own row of it waits for the answer.
    for (const name of ["TimelineWorkEntryRow.tsx", "TimelineWorkGroupRows.tsx"]) expect(patched(name)).toMatch(/if \(pendingApproval\) return null;/);
  });
});
