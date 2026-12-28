// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { acceptAllMemory, acceptMemoryItem, acceptSuggestion, answerFollowUp, dismissMemoryItem, dismissSuggestion } from "./accept";
import { startHarnessReview } from "./analyst";
import { resetSuggestionNews, toldFiled } from "./news";
import { resetSuggestions, suggestionsStore } from "./store";
import { SuggestionsTabLabel } from "./SuggestionsTabLabel";
import { SuggestionsView } from "./SuggestionsView";
import { scanMemory } from "./watch";
import { EMPTY_PROJECT_SUGGESTIONS, type ProjectSuggestions, type Suggestion } from "./types";
import { setAnswerHold } from "@/lib/answerHold";

// What a press does, not when it counts: that is unreadAnswers.test.tsx's.
setAnswerHold(0);

vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("./accept", () => ({
  acceptSuggestion: vi.fn(() => Promise.resolve()),
  dismissSuggestion: vi.fn(() => Promise.resolve()),
  acceptMemoryItem: vi.fn(() => Promise.resolve(true)),
  dismissMemoryItem: vi.fn(() => Promise.resolve()),
  acceptAllMemory: vi.fn(() => Promise.resolve()),
  answerFollowUp: vi.fn(() => Promise.resolve()),
}));
vi.mock("./analyst", () => ({ startHarnessReview: vi.fn(() => Promise.resolve()) }));
vi.mock("./watch", () => ({ scanMemory: vi.fn(() => Promise.resolve()) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;

const preset: Suggestion = {
  id: "s-preset",
  kind: "preset",
  title: "Save “Review kit” as a preset",
  why: "Spawned 4 times since Dec 12 with the same 2 items",
  evidence: ["Spawned: review the auth change", "Spawned: review the db change"],
  draft: { kind: "preset", name: "Review kit", agent: "claude", skills: ["code-review"], plugins: ["github@claude-plugins"], mcpServers: [], instructions: "Review the diff first.\nThen run the tests." },
  source: "app",
  fingerprint: "preset:a",
  status: "new",
  at: 1,
};
const fleet: Suggestion = {
  id: "s-fleet",
  kind: "fleetType",
  title: "Make “Writer, Verifier team” a fleet type",
  why: "The same 2 roles were spawned together 2 times",
  evidence: [],
  draft: {
    kind: "fleetType",
    name: "Writer, Verifier team",
    description: "",
    playbook: "",
    roles: [
      { name: "Writer", description: "", skills: [], plugins: [], mcpServers: [], level: null, maxAtOnce: 3 },
      { name: "Verifier", description: "", skills: [], plugins: [], mcpServers: [], level: null, maxAtOnce: null },
    ],
    phases: [
      { title: "Write", goal: "", roles: ["Writer"] },
      { title: "Verify", goal: "", roles: ["Verifier"] },
    ],
  },
  source: "app",
  fingerprint: "fleet:a",
  status: "new",
  at: 2,
};
const skill: Suggestion = {
  id: "s-skill",
  kind: "skill",
  title: "Turn the “release” facts into a skill",
  why: "6 facts in the memory are about “release”",
  evidence: ["release-a", "release-b"],
  draft: { kind: "skill", name: "release", description: "When cutting a release", body: Array.from({ length: 9 }, (_, i) => `line ${i + 1}`).join("\n") },
  source: "memory",
  fingerprint: "skill:memory:release",
  status: "new",
  at: 3,
};
const plugin: Suggestion = {
  id: "s-plugin",
  kind: "plugin",
  title: "Install a plugin",
  why: "It would have saved the manual reviews",
  evidence: [],
  draft: { kind: "plugin", plugin: "reviewer@some-market" },
  source: "agent",
  by: "Flash",
  fingerprint: "plugin:a",
  status: "new",
  at: 4,
};
const memory: Suggestion = {
  id: "s-memory",
  kind: "memory",
  title: "Tidy the memory",
  why: "Two facts say the same thing",
  evidence: [],
  draft: {
    kind: "memory",
    items: [
      { item: { op: "add", text: "Releases go out on Fridays", about: "release" }, fingerprint: "m:add", status: "new" },
      { item: { op: "merge", facts: [{ name: "a-one", version: "v1" }, { name: "a-two", version: "v2" }], text: "Run vitest with three workers", about: "tests" }, fingerprint: "m:merge", status: "new" },
      { item: { op: "forget", fact: { name: "stale-fact", version: "v3" }, why: "The script is gone" }, fingerprint: "m:forget", status: "new" },
      { item: { op: "instructions", text: "Never touch the release workflow" }, fingerprint: "m:instr", status: "dismissed" },
    ],
  },
  source: "agent",
  by: "Flash",
  fingerprint: "memory:a",
  status: "new",
  at: 5,
};
const followUp: Suggestion = {
  ...skill,
  id: "s-follow",
  status: "accepted",
  followUp: "facts",
  draft: { ...(skill.draft as Extract<Suggestion["draft"], { kind: "skill" }>), facts: [{ name: "release-a", version: "v1" }, { name: "release-b", version: "v2" }] },
  at: 6,
};

function seed(items: Suggestion[], status: "ready" | "loading" | "error" = "ready") {
  const value: ProjectSuggestions = { ...EMPTY_PROJECT_SUGGESTIONS, items };
  suggestionsStore.setState({ byProject: { p1: value }, status: { p1: status } });
}

async function settle() {
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
}
async function mount(ui = <SuggestionsView projectId="p1" />) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(ui));
  await settle();
}
const click = (element: Element | null) => act(async () => (element as HTMLElement).click());
const card = (id: string) => host.querySelector<HTMLElement>(`[data-suggestion="${id}"]`)!;
const button = (within: ParentNode, text: string) => [...within.querySelectorAll("button")].find((b) => b.textContent === text) ?? null;

beforeEach(() => {
  mockIPC(() => undefined);
  resetSuggestions();
  resetSuggestionNews();
  vi.clearAllMocks();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
});

describe("the Suggestions inbox", () => {
  it("says there is nothing yet, with the Improve button as its way on", async () => {
    seed([]);
    await mount();
    const empty = host.querySelector("[data-suggestions='empty']")!;
    expect(empty.textContent).toContain("No suggestions yet");
    await click(button(empty, "Improve this project's setup"));
    expect(startHarnessReview).toHaveBeenCalledWith("p1");
  });

  it("reads the project's suggestions and its memory once, and tells the toast it is on screen", async () => {
    seed([preset]);
    await mount();
    expect(scanMemory).toHaveBeenCalledTimes(1);
    expect(scanMemory).toHaveBeenCalledWith("p1");
    // On screen, a new suggestion needs no toast: the inbox is registered until the view goes.
    toldFiled("p1", preset);
    expect(toast).not.toHaveBeenCalled();
    await act(async () => root.unmount());
    root = createRoot(host);
    toldFiled("p1", preset);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("says it is reading, and says when it could not read, with a way to try again", async () => {
    mockIPC((command) => {
      if (command === "get_setting") throw new Error("the database is locked");
      return undefined;
    });
    await mount();
    expect(host.textContent).toContain("Could not read the suggestions");
    expect(button(host, "Try again")).not.toBeNull();
  });

  it("lists the newest first, each with its kind, its source and its why", async () => {
    seed([preset, fleet, skill, plugin]);
    await mount();
    const ids = [...host.querySelectorAll<HTMLElement>("[data-suggestion]")].map((el) => el.dataset.suggestion);
    expect(ids).toEqual(["s-plugin", "s-skill", "s-fleet", "s-preset"]);
    expect(card("s-preset").querySelector("[data-kind-tag]")!.textContent).toBe("Preset");
    expect(card("s-preset").querySelector("[data-source]")!.textContent).toBe("Spotted by dummyPlane");
    expect(card("s-skill").querySelector("[data-source]")!.textContent).toBe("From the memory");
    expect(card("s-plugin").querySelector("[data-source]")!.textContent).toBe("From Flash");
    expect(card("s-preset").querySelector("[data-why]")!.textContent).toBe(preset.why);
    // Several cards stand together: none of their Accepts is the page's filled button.
    expect(host.querySelectorAll('[data-suggestion] [data-variant="default"]')).toHaveLength(0);
  });

  it("shows a preset's kit as chips and its first line, and Accept answers for the suggestion", async () => {
    seed([preset]);
    await mount();
    const draft = card("s-preset").querySelector("[data-draft='preset']")!;
    expect(draft.textContent).toContain("code-review");
    expect(draft.textContent).toContain("github@claude-plugins");
    expect(draft.textContent).toContain("Review the diff first.");
    expect(draft.textContent).not.toContain("Then run the tests.");
    await click(card("s-preset").querySelector("[data-suggestion-accept]"));
    expect(acceptSuggestion).toHaveBeenCalledWith("p1", "s-preset");
    await click(card("s-preset").querySelector("[data-suggestion-dismiss]"));
    expect(dismissSuggestion).toHaveBeenCalledWith("p1", "s-preset");
  });

  it("says a preset with no kit has none", async () => {
    seed([{ ...preset, draft: { ...(preset.draft as Extract<Suggestion["draft"], { kind: "preset" }>), skills: [], plugins: [] } }]);
    await mount();
    expect(card("s-preset").querySelector("[data-draft='preset']")!.textContent).toContain("No skills, plugins or MCP servers");
  });

  it("shows a fleet type's roles, with how many at once, and its phases in order", async () => {
    seed([fleet]);
    await mount();
    const draft = card("s-fleet").querySelector("[data-draft='fleetType']")!;
    expect(draft.textContent).toContain("Writer ×3");
    expect(draft.textContent).toContain("Verifier");
    expect(draft.textContent).toContain("Write → Verify");
  });

  it("shows a skill's first lines and all of them on Show all", async () => {
    seed([skill]);
    await mount();
    const body = () => card("s-skill").querySelector("[data-skill-body]")!.textContent!;
    expect(body().split("\n")).toHaveLength(6);
    expect(body()).not.toContain("line 9");
    await click(button(card("s-skill"), "Show all"));
    expect(body()).toContain("line 9");
    expect(button(card("s-skill"), "Show less")).not.toBeNull();
  });

  it("gives a plugin's id word for word, in code", async () => {
    seed([plugin]);
    await mount();
    expect(card("s-plugin").querySelector("[data-draft='plugin'] code")!.textContent).toBe("reviewer@some-market");
  });

  it("keeps the evidence behind a disclosure, with its count", async () => {
    seed([preset]);
    await mount();
    const evidence = card("s-preset").querySelector("details[data-evidence]")!;
    expect(evidence.querySelector("summary")!.textContent).toBe("Evidence2");
    expect(evidence.hasAttribute("open")).toBe(false);
    expect(evidence.textContent).toContain("Spawned: review the auth change");
  });

  it("lists a memory suggestion's waiting edits, each with its own Accept and Dismiss", async () => {
    seed([memory]);
    await mount();
    const rows = [...card("s-memory").querySelectorAll<HTMLElement>("[data-memory-item]")];
    // The edit already decided is not shown.
    expect(rows.map((row) => row.dataset.memoryItem)).toEqual(["add", "merge", "forget"]);
    expect(rows[1].textContent).toContain("Merge 2 facts");
    expect(rows[1].textContent).toContain("a-one, a-two");
    expect(rows[1].textContent).toContain("Run vitest with three workers");
    expect(rows[2].textContent).toContain("stale-fact");
    expect(rows[2].textContent).toContain("The script is gone");
    await click(button(rows[1], "Accept"));
    expect(acceptMemoryItem).toHaveBeenCalledWith("p1", "s-memory", "m:merge");
    await click(button(rows[2], "Dismiss"));
    expect(dismissMemoryItem).toHaveBeenCalledWith("p1", "s-memory", "m:forget");
  });

  it("accepts and dismisses a whole memory suggestion at once", async () => {
    seed([memory]);
    await mount();
    await click(button(card("s-memory"), "Accept all"));
    expect(acceptAllMemory).toHaveBeenCalledWith("p1", "s-memory");
    expect(acceptSuggestion).not.toHaveBeenCalled();
    await click(button(card("s-memory"), "Dismiss all"));
    expect(dismissSuggestion).toHaveBeenCalledWith("p1", "s-memory");
  });

  it("asks of an accepted memory skill whether its facts stay, and sends the answer", async () => {
    seed([followUp]);
    await mount();
    const asked = card("s-follow");
    expect(asked.textContent).toContain("The skill holds 2 facts from the memory. Keep them there?");
    expect(button(asked, "Accept")).toBeNull();
    await click(button(asked, "Keep them"));
    expect(answerFollowUp).toHaveBeenLastCalledWith("p1", "s-follow", false);
    await click(button(asked, "Forget them"));
    expect(answerFollowUp).toHaveBeenLastCalledWith("p1", "s-follow", true);
  });

  it("holds the buttons while an answer is being saved", async () => {
    let finish: () => void = () => undefined;
    vi.mocked(acceptSuggestion).mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    seed([preset]);
    await mount();
    await click(card("s-preset").querySelector("[data-suggestion-accept]"));
    expect(card("s-preset").querySelector<HTMLButtonElement>("[data-suggestion-accept]")!.disabled).toBe(true);
    expect(card("s-preset").querySelector<HTMLButtonElement>("[data-suggestion-dismiss]")!.disabled).toBe(true);
    await act(async () => finish());
    expect(card("s-preset").querySelector<HTMLButtonElement>("[data-suggestion-accept]")!.disabled).toBe(false);
  });

  it("starts the harness review from its button over the list", async () => {
    seed([preset]);
    await mount();
    await click(host.querySelector("[data-improve-harness]"));
    expect(startHarnessReview).toHaveBeenCalledWith("p1");
  });
});

describe("the Suggestions tab's label", () => {
  const label = () => host.querySelector("[data-tab-count]");

  it("is the name alone while nothing waits", async () => {
    seed([]);
    await mount(<SuggestionsTabLabel projectId="p1" />);
    expect(host.textContent).toBe("Suggestions");
    expect(label()).toBeNull();
  });

  it("counts what waits, not an accepted suggestion that only asks about its facts", async () => {
    seed([preset, fleet, followUp]);
    await mount(<SuggestionsTabLabel projectId="p1" />);
    expect(label()!.textContent).toBe("2");
    expect(label()!.getAttribute("aria-label")).toBe("2 suggestions");
    await act(async () => suggestionsStore.setState({ byProject: { p1: { ...EMPTY_PROJECT_SUGGESTIONS, items: [preset] } } }));
    expect(label()!.getAttribute("aria-label")).toBe("1 suggestion");
  });
});
