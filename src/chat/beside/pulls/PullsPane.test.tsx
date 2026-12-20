// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { chatStore } from "@/engine/chatStore";
import type { PullRequestCheck } from "@/engine/ported/pullRequestChecks";
import { emptyChat } from "@/engine/reducer";
import { shellStore } from "@/engine/roster";
import { emptyShell } from "@/engine/shell";
import { nodesStore } from "@/store/nodes";
import PullsPane from "./PullsPane";

vi.mock("@excalidraw/excalidraw", () => ({}));
const engine = vi.hoisted(() => ({ detail: vi.fn(), checks: vi.fn(), open: vi.fn() }));
vi.mock("@/engine/code/chat", () => ({ pullDetail: engine.detail, pullChecks: engine.checks }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: engine.open }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const URL_OF = (n: number) => `https://github.com/example/example-project/pull/${n}`;
const link = (number: number, more: { url?: string; head?: string; base?: string; state?: string; isDraft?: boolean; checksState?: string; unread?: boolean } = {}) => ({
  host: "github.com",
  repository: "example/example-project",
  number,
  url: more.url ?? URL_OF(number),
  source: "agent",
  linkedAt: `2026-01-0${number % 9}`,
  snapshot: more.unread
    ? null
    : {
        state: more.state ?? "open",
        title: `Title ${number}`,
        headBranch: more.head ?? `work-${number}`,
        baseBranch: more.base ?? "main",
        isDraft: more.isDraft ?? false,
        updatedAt: null,
        checksState: more.checksState ?? null,
      },
  stack: null,
});

function linked(...links: ReturnType<typeof link>[]) {
  shellStore.setState({ shell: { ...emptyShell, records: { t1: { projectId: "p", pullRequests: links } } } });
}

const check = (name: string, status: PullRequestCheck["status"], more: Partial<PullRequestCheck> = {}): PullRequestCheck => ({
  name,
  status,
  description: null,
  url: `https://ci.example.com/${name}`,
  ...more,
});
const detail = (checks: PullRequestCheck[], more: object = {}) => ({ ok: true, value: { title: "Fix the login redirect", state: "open", checks, ...more } });
const polled = (checks: PullRequestCheck[], more: object = {}) => ({ ok: true, value: { state: "open", checks, ...more } });

let visibility: DocumentVisibilityState = "visible";
let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  engine.detail.mockReset().mockResolvedValue(detail([check("unit", "success")]));
  engine.checks.mockReset().mockResolvedValue(polled([check("unit", "success")]));
  engine.open.mockReset().mockResolvedValue(undefined);
  shellStore.setState({ shell: emptyShell });
  chatStore.setState({ chats: { n: emptyChat }, links: { n: { state: "ready" } } });
  nodesStore.setState({
    nodes: { n: { workspaceId: "w", kind: "terminal", payload: { name: "Quill", agent: "claude", title: "Quill", cwd: "C:/example-project", shell: "default", command: "", engine: { threadId: "t1" } } as never } },
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
});

const draw = () =>
  act(async () =>
    root.render(
      <TooltipProvider>
        <PullsPane nodeId="n" />
      </TooltipProvider>,
    ),
  );
const one = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const all = <T extends HTMLElement = HTMLElement>(selector: string) => [...document.querySelectorAll<T>(selector)];
const click = (element: Element) => act(async () => void element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
const button = (text: string) => all<HTMLButtonElement>("button").find((b) => b.textContent?.trim() === text);
const summary = () => one("[data-checks-summary]")?.textContent;
const state = () => one("[data-pull-state]")?.textContent;
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const see = (next: DocumentVisibilityState) =>
  act(async () => {
    visibility = next;
    document.dispatchEvent(new Event("visibilitychange"));
  });

describe("the states", () => {
  it("says there is none, and what makes one appear", async () => {
    await draw();
    expect(host.textContent).toContain("No pull request yet");
    expect(host.textContent).toContain("once this chat's branch has a pull request");
    expect(engine.detail).not.toHaveBeenCalled();
  });

  it("does not say none when nothing could be read", async () => {
    chatStore.setState({ links: { n: { state: "connecting" } } });
    await draw();
    expect(host.textContent).toContain("Not connected to the engine");
    expect(host.textContent).not.toContain("No pull request yet");
  });

  it("shows the one pull request with its checks, what failed first, the unlisted and skipped counted nowhere", async () => {
    linked(link(42, { head: "fix/login" }));
    engine.detail.mockResolvedValue(
      detail([check("unit", "success"), check("docs", "skipped"), check("more", "pending", { placeholder: true, description: "12 more on the host", url: null }), check("e2e", "pending"), check("lint", "failure")]),
    );
    await draw();
    expect(one("[data-pull-detail]")?.textContent).toContain("#42Fix the login redirect");
    expect(state()).toBe("Open");
    expect(host.textContent).toContain("fix/login → main");
    expect(summary()).toBe("1 failed, 1 running, 1 passed");
    expect(all("[data-check]").map((row) => row.textContent)).toEqual(["lintFailed", "e2eRunning", "unitPassed", "docsSkipped", "more12 more on the hostNot listed"]);
    expect(all("ul[aria-label='Pull requests of this chat']")).toHaveLength(0);
  });

  it("says what waits for approval", async () => {
    linked(link(42));
    engine.detail.mockResolvedValue(detail([check("deploy", "action-required")], { workflowApprovalsRequired: 2 }));
    await draw();
    expect(summary()).toBe("1 needs approval");
    expect(host.textContent).toContain("2 workflows wait for approval");
  });

  it("keeps a draft a draft, and takes merged from whoever says it", async () => {
    linked(link(42, { isDraft: true }));
    await draw();
    expect(state()).toBe("Draft");
    engine.detail.mockResolvedValue(detail([], { state: "merged" }));
    await act(async () => root.unmount());
    root = createRoot(host);
    await draw();
    expect(state()).toBe("Merged");
  });

  it("draws one the engine has not read yet", async () => {
    linked(link(42, { unread: true }));
    engine.detail.mockReturnValue(new Promise(() => undefined));
    await draw();
    expect(state()).toBe("Not read yet");
  });

  it("says why a read failed, keeps what the list knows, and tries again", async () => {
    linked(link(42, { checksState: "failing" }));
    engine.detail.mockResolvedValue({ ok: false, message: "rate limited" });
    engine.checks.mockResolvedValue({ ok: false, message: "rate limited" });
    await draw();
    expect(host.textContent).toContain("Could not read this pull request");
    expect(host.textContent).toContain("rate limited");
    expect(one("[data-pull-detail]")?.textContent).toContain("Title 42");
    expect(summary()).toBe("Failing");
    engine.detail.mockResolvedValue(detail([check("unit", "success")]));
    await click(button("Try again")!);
    expect(summary()).toBe("1 passed");
    expect(host.textContent).not.toContain("Could not read");
  });

  it("shows the checks it could read when the pull request itself failed", async () => {
    linked(link(42));
    engine.detail.mockResolvedValue({ ok: false, message: "no" });
    engine.checks.mockResolvedValue(polled([check("lint", "failure")]));
    await draw();
    expect(summary()).toBe("1 failed");
  });
});

describe("links", () => {
  it("opens the pull request and a check in the browser, through the app", async () => {
    linked(link(42));
    await draw();
    await click(button("Open on GitHub")!);
    await click(one("[aria-label='Open unit']")!);
    expect(engine.open.mock.calls).toEqual([[URL_OF(42)], ["https://ci.example.com/unit"]]);
    expect(document.querySelector("a")).toBeNull();
  });

  it("draws no link for an address that is not of the web", async () => {
    linked(link(42, { url: "javascript:alert(1)" }));
    engine.detail.mockResolvedValue(detail([check("unit", "success", { url: "javascript:alert(2)" })]));
    await draw();
    expect(one("[data-open-pull]")).toBeNull();
    expect(one("[aria-label='Open unit']")).toBeNull();
  });

  it("names another host by its own name", async () => {
    linked(link(42, { url: "https://git.example.com/a/b/pulls/42" }));
    await draw();
    expect(button("Open on git.example.com")).toBeTruthy();
  });
});

describe("several", () => {
  it("lists a stack in order, each step in, and shows the one picked", async () => {
    linked(link(1, { head: "one" }), link(2, { head: "two", base: "one" }));
    await draw();
    expect(all("[data-pull]").map((row) => [row.dataset.pull, row.dataset.depth])).toEqual([["1", "0"], ["2", "1"]]);
    expect(host.textContent).toContain("Stack of 2");
    expect(host.textContent).toContain("2 pull requests");
    await click(one("[data-pull='1']")!);
    expect(one("[data-pull='1']")?.getAttribute("aria-current")).toBe("true");
    expect(one("[data-pull-detail]")?.getAttribute("data-pull-detail")).toBe("1");
    expect(engine.detail.mock.calls.at(-1)![0]).toMatchObject({ projectId: "p", number: 1 });
  });

  it("says nothing with the answer about one left behind", async () => {
    linked(link(1), link(2));
    let late!: (value: unknown) => void;
    await draw();
    engine.detail.mockReturnValueOnce(new Promise((resolve) => (late = resolve)));
    const other = all("[data-pull]").find((row) => !row.getAttribute("aria-current"))!;
    const first = all("[data-pull]").find((row) => row.getAttribute("aria-current"))!;
    await click(other);
    await click(first);
    await act(async () => late(detail([check("old", "failure")])));
    expect(summary()).toBe("1 passed");
  });
});

describe("reading again", () => {
  it("reads the checks again while the window is seen, and not while it is not", async () => {
    vi.useFakeTimers();
    linked(link(42));
    engine.detail.mockResolvedValue(detail([check("unit", "pending")]));
    engine.checks.mockResolvedValue(polled([check("unit", "pending")]));
    await draw();
    expect(engine.checks).not.toHaveBeenCalled();
    await pass(45_000);
    expect(engine.checks).toHaveBeenCalledTimes(1);
    await see("hidden");
    await pass(600_000);
    expect(engine.checks).toHaveBeenCalledTimes(1);
    engine.checks.mockResolvedValue(polled([check("unit", "success")]));
    await see("visible");
    expect(engine.checks).toHaveBeenCalledTimes(2);
    expect(summary()).toBe("1 passed");
    await act(async () => root.unmount());
    await pass(600_000);
    expect(engine.checks).toHaveBeenCalledTimes(2);
  });

  it("never lets an older answer take a newer one's place", async () => {
    vi.useFakeTimers();
    linked(link(42));
    await draw();
    let late!: (value: unknown) => void;
    engine.checks.mockReturnValueOnce(new Promise((resolve) => (late = resolve)));
    await pass(60_000);
    engine.checks.mockResolvedValue(polled([check("unit", "failure")]));
    await see("visible");
    await act(async () => late(polled([check("unit", "pending")])));
    expect(summary()).toBe("1 failed");
  });
});

describe("a lost connection", () => {
  const connection = (state: "ready" | "reconnecting") => act(async () => chatStore.setState({ links: { n: { state } } }));

  it("offers nothing to try for one never read while not connected", async () => {
    linked(link(42));
    await connection("reconnecting");
    await draw();
    expect(host.textContent).toContain("Not connected to the engine");
    expect(button("Try again")).toBeUndefined();
    expect(engine.detail).not.toHaveBeenCalled();
  });

  it("keeps what was read while not connected, and after a read that fails once back", async () => {
    linked(link(42));
    await draw();
    await connection("reconnecting");
    expect(summary()).toBe("1 passed");
    expect(host.textContent).not.toContain("Not connected");
    engine.detail.mockResolvedValue({ ok: false, message: "timed out" });
    engine.checks.mockResolvedValue({ ok: false, message: "timed out" });
    await connection("ready");
    expect(summary()).toBe("1 passed");
    expect(host.textContent).toContain("timed out");
    expect(one("[data-pull-detail]")?.textContent).toContain("Fix the login redirect");
  });
});
