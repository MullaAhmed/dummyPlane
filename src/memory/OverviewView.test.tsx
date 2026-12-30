// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { Fact } from "./ipc";
import { memoryChanged, memoryStore } from "./memoryStore";
import { OverviewView } from "./OverviewView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let project: string | null;
let global: string;
let facts: Fact[];
let notes: number;
let seen: string | null;
let failing: string | null;
let host: HTMLElement;
let root: Root;

const fact = (name: string, at: string, about: string, text: string, by = "Flash"): Fact => ({ name, by, at, about, text, version: `v:${name}` });

function serve() {
  mockIPC((command, raw) => {
    const args = (raw ?? {}) as Record<string, unknown>;
    if (command === failing) throw { kind: "io", message: `${command} refused` };
    switch (command) {
      case "memory_instructions":
        return project === null ? null : { text: project, version: "v1" };
      case "memory_learned":
        return { facts, skipped: 0 };
      case "notes_all":
        return { notes: Array.from({ length: notes }, (_, index) => ({ name: `n${index}`, text: "", version: `v${index}` })), skipped: 0 };
      case "get_setting":
        return args.key === "memory.instructions" ? global : args.key === "memory.seen.p1" ? seen : null;
      default:
        return undefined;
    }
  });
}

async function settle() {
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
}
async function mount() {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<OverviewView projectId="p1" />));
  await settle();
}

beforeEach(() => {
  project = "Never touch the release workflow.";
  global = "Answer in short sentences.";
  facts = [
    fact("shim", "2026-12-12T10:00:00.000Z", "tooling", "The pnpm shim is broken: run tsc through node."),
    fact("workers", "2026-12-11T10:00:00.000Z", "tests", "Run vitest with three workers."),
    fact("keys", "2026-12-01T10:00:00.000Z", "tests", "The router's level keys are French."),
  ];
  notes = 2;
  seen = "2026-12-11T12:00:00.000Z";
  failing = null;
  serve();
  memoryStore.setState({ view: "overview", revision: 0 });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
});

const rowOf = (view: string) => host.querySelector<HTMLButtonElement>(`[data-overview-row="${view}"]`)!;
const launchFacts = () => [...host.querySelectorAll<HTMLElement>("[data-launch-fact]")].map((li) => li.dataset.launchFact);

describe("the memory at a glance", () => {
  it("says in one sentence what a new agent starts with", async () => {
    await mount();
    expect(host.textContent).toContain("Every new agent of this project reads your instructions and the newest 3 learned facts when it starts");
  });

  it("gives each part what it holds, and the way into it", async () => {
    await mount();
    expect(rowOf("instructions").textContent).toContain("59 of 4,000 characters");
    expect(rowOf("learned").textContent).toContain("3 facts in 2 subjects");
    expect(rowOf("learned").textContent).toContain("3 read at the start · 1 new");
    expect(rowOf("notes").textContent).toContain("2 notes");
    expect(rowOf("notes").getAttribute("aria-label")).toBe("Open Notes");
    await act(async () => rowOf("notes").click());
    expect(memoryStore.getState().view).toBe("notes");
  });

  it("lists the facts a launch reads, as the launch picks them", async () => {
    facts = Array.from({ length: 14 }, (_, index) => fact(`long-${index}`, `2026-12-${String(20 - index).padStart(2, "0")}T10:00:00.000Z`, "", "x".repeat(480), ""));
    await mount();
    expect(launchFacts()).toEqual(Array.from({ length: 12 }, (_, index) => `long-${index}`));
    expect(host.textContent).toContain("the newest 12 of 14 learned facts");
    expect(rowOf("learned").textContent).toContain("12 read at the start");
  });

  it("says when the instructions pass what a launch reads", async () => {
    project = "x".repeat(4_100);
    await mount();
    expect(rowOf("instructions").textContent).toContain("4,126 characters");
    expect(rowOf("instructions").textContent).toContain("A new agent reads up to the first 4,000");
  });

  it("says what is empty, in words", async () => {
    project = null;
    global = "";
    facts = [];
    notes = 0;
    await mount();
    expect(rowOf("instructions").textContent).toContain("None written");
    expect(rowOf("learned").textContent).toContain("Nothing learned yet");
    expect(rowOf("notes").textContent).toContain("No notes yet");
    expect(host.textContent).toContain("No fact yet: agents save one with remember");
    expect(host.textContent).toContain("Notes, and the facts agents will learn, it reads with the memory tool");
  });

  it("says which part could not be read, and shows the rest", async () => {
    failing = "memory_learned";
    await mount();
    expect(rowOf("learned").textContent).toContain("Could not be read");
    expect(rowOf("notes").textContent).toContain("2 notes");
  });

  it("says a failed read once, as every failed read, and reads again on Try again", async () => {
    failing = "memory_learned";
    await mount();
    const problem = () => host.querySelector<HTMLElement>("[data-problem='error']");
    expect(host.querySelectorAll("[data-problem]")).toHaveLength(1);
    expect(problem()!.textContent).toContain("Could not read the memory");
    expect(problem()!.textContent).toContain("memory_learned refused");
    const again = [...problem()!.querySelectorAll("button")].find((b) => b.textContent === "Try again")!;
    await act(async () => again.click());
    await settle();
    expect(problem(), "it still fails").not.toBeNull();
    failing = null;
    await act(async () => problem()!.querySelector("button")!.click());
    await settle();
    expect(problem()).toBeNull();
    expect(rowOf("learned").textContent).toContain("3 facts in 2 subjects");
  });

  it("reads again when the memory changes", async () => {
    await mount();
    facts = [...facts, fact("new", "2026-12-13T10:00:00.000Z", "tests", "Saved while the tab was open.")];
    await act(async () => memoryChanged("p1"));
    await settle();
    expect(rowOf("learned").textContent).toContain("4 facts in 2 subjects");
  });
});

it("says the facts could not be read at the start, not that there is none (audit 54)", async () => {
  failing = "memory_learned";
  await mount();
  const launch = host.querySelector("[data-overview-launch]")!.textContent;
  expect(launch).toContain("Could not be read");
  expect(launch).not.toContain("No fact yet");
  expect(launch, "nor a count of what was not read").not.toMatch(/Read at the start\s*0/);
});
