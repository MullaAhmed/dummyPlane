import { describe, expect, it } from "vitest";
import type { TerminalPayload } from "@/nodes/types";
import { saidOf } from "./said";

const payload = (more: Partial<TerminalPayload> = {}) => ({ title: "Lint sweep", agent: "claude", cwd: "D:/p", shell: "default", command: "", ...more }) as TerminalPayload;
const running = { state: "running" } as const;
const at = (activity: "idle" | "working" | "waiting", more: object = {}) => ({ nodeId: "a", activity, since: 0, ...more });

describe("the app's word for a chat, as its row in the Chat view's list says it", () => {
  it("is the card's: Ready, Working, Waiting, Failed", () => {
    expect(saidOf(running, at("idle"), payload())).toEqual({ word: "Ready", dot: "idle" });
    expect(saidOf(running, at("working"), payload())).toEqual({ word: "Working", dot: "working" });
    expect(saidOf(running, at("waiting"), payload())).toEqual({ word: "Waiting", dot: "waiting" });
    expect(saidOf(running, at("idle", { failed: "no" }), payload())).toEqual({ word: "Failed", dot: "error" });
  });

  it("says Done only after a report, and what else a report says", () => {
    const report = (status: "done" | "blocked" | "failed") => payload({ lastReport: { status, summary: "s" } });
    expect(saidOf(running, at("idle"), report("done"))).toEqual({ word: "Done", dot: "done" });
    expect(saidOf(running, at("idle"), report("blocked"))).toEqual({ word: "Blocked", dot: "waiting" });
    expect(saidOf(running, at("idle"), report("failed"))).toEqual({ word: "Failed", dot: "error" });
    expect(saidOf(running, at("working"), report("done"))).toEqual({ word: "Working", dot: "working" });
  });

  it("of a chat of a canvas not read says its report alone, else nothing", () => {
    expect(saidOf(undefined, undefined, payload())).toBeUndefined();
    expect(saidOf(undefined, undefined, payload({ lastReport: { status: "done", summary: "s" } }))).toEqual({ word: "Done", dot: "done" });
  });

  it("says a chat put to sleep is Asleep", () => {
    expect(saidOf(undefined, undefined, payload({ stoppedIdle: true }))).toEqual({ word: "Asleep", dot: "asleep" });
  });
});
