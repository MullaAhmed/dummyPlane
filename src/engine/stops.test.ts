import { describe, expect, it } from "vitest";
import { pillActivity, pillOf } from "@/nodes/terminal/pill";
import { chatAgentState } from "./agentState";
import { applyItem, chatPhase, emptyChat, lastStop } from "./reducer";
import { stopBy, stopReason, type StopBy } from "./stops";

const READY = { state: "ready" } as const;
const run = (ordinal: number, status = "interrupted") => ({ id: `r${ordinal}`, ordinal, status, startedAt: "2026-12-25T10:00:00Z" });
const asked = (ordinal: number, message: string, more: object = {}) => ({ id: `stop-${ordinal}-${message}`, type: "run_interrupt_request", runId: `r${ordinal}`, ordinal: ordinal * 1_000_000 + 4, status: "completed", message, ...more });
/** A chat read back whole, as after a restart. */
const read = (runs: object[], turnItems: object[]) => applyItem(emptyChat, { kind: "snapshot", snapshotSequence: 1, projection: { thread: { id: "t" }, runs, turnItems } });

describe("who stopped a turn", () => {
  it("is told by the words the engine kept: none of ours for the person's", () => {
    expect(stopReason("person")).toEqual({});
    for (const by of ["guard", "agent", "app"] as StopBy[]) expect(stopBy(stopReason(by).reason)).toBe(by);
    for (const words of ["Stopped by user", "Force stopped by user"]) expect(stopBy(words)).toBe("person");
    expect(stopBy("Budget ran out")).toBe("app");
  });

  it("reads Stopped for the person's own, after a restart too, and Interrupted for every other", () => {
    const persons = read([run(1)], [asked(1, "Stopped by user")]);
    expect(chatPhase(persons)).toBe("stopped");
    expect(chatAgentState(READY, persons).activity).toEqual({ activity: "idle", interrupted: true, stop: "person" });
    for (const by of ["guard", "agent", "app"] as const) {
      const other = read([run(1)], [asked(1, stopReason(by).reason!)]);
      expect(chatPhase(other)).toBe("interrupted");
      expect(chatAgentState(READY, other).activity).toEqual({ activity: "idle", interrupted: true, stop: by });
    }
  });

  it("reads Interrupted for a run nobody asked to stop, and one whose stop was taken back", () => {
    expect(chatAgentState(READY, read([run(1)], [])).activity).toEqual({ activity: "idle", interrupted: true });
    expect(chatPhase(read([run(1)], [asked(1, "Stopped by user", { status: "cancelled" })]))).toBe("interrupted");
  });

  it("reads the last run's stop alone, by the first who asked", () => {
    expect(chatPhase(read([run(1), run(2)], [asked(1, "Stopped by user")]))).toBe("interrupted");
    expect(lastStop(read([run(1)], [asked(1, stopReason("guard").reason!), asked(1, "Stopped by user", { ordinal: 1_000_009 })]))).toBe("guard");
    expect(chatPhase(read([run(1, "completed")], [asked(1, "Stopped by user")]))).toBe("idle");
  });
});

it("says Stopped on the pill of a chat the person stopped, and Interrupted for any other stop", () => {
  const word = (stop: StopBy | "someone") => pillOf({ state: "running" }, pillActivity({ state: "running" }, { activity: "idle", since: 1, interrupted: true, stop })).label;
  expect(word("person")).toBe("Stopped");
  for (const stop of ["guard", "agent", "app", "someone"] as const) expect(word(stop)).toBe("Interrupted");
});
