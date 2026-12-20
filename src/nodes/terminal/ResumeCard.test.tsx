// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { answerStartsWith } from "@/agents/startQuestion";
import { terminalStatusStore } from "@/store/terminalStatus";
import { relaunchTerminal } from "./registry";
import { ResumeCard } from "./ResumeCard";

vi.mock("./registry", () => ({ relaunchTerminal: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const payload: TerminalPayload = { title: "Installation · Codex", name: "Batman", agent: "custom", cwd: "C:/code", shell: "powershell", command: "irm x | iex" };

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.mocked(relaunchTerminal).mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

/** The node's record, which a start reads after the question. */
const keep = (terminal: TerminalPayload) => nodesStore.setState({ nodes: { n: { workspaceId: "w1", kind: "terminal", payload: terminal } as NodeRecord } });
const render = (terminal: TerminalPayload) => {
  keep(terminal);
  return act(async () => root.render(<ResumeCard nodeId="n" payload={terminal} status={{ state: "exited", code: 0 }} />));
};

it("says that typing restarts an ordinary terminal as the click does", async () => {
  await render(payload);
  expect(host.textContent).toContain("Restart?");
  expect(host.textContent).toContain("Click or type");
});

it("does not promise it on a one-shot command, which only the click runs again", async () => {
  await render({ ...payload, oneShot: true });
  expect(host.textContent).not.toContain("typing");
  expect(host.textContent).toContain("Click to run the command again");
  await act(async () => host.querySelector("button")!.click());
  expect(relaunchTerminal).toHaveBeenCalledWith("n", { ...payload, oneShot: true }, "new");
});

it("over a shell whose Claude exited, offers the conversation back and says typing goes to the shell", async () => {
  const claude: TerminalPayload = { ...payload, title: "Claude", agent: "claude", command: "", sessionId: "0b9c4b5e-6f1a-4c39-9d2e-8f6c2d1a7e10" };
  keep(claude);
  await act(async () => root.render(<ResumeCard nodeId="n" payload={claude} status={{ state: "running" }} left />));
  expect(host.textContent).toContain("Claude exited");
  expect(host.textContent).toContain("type claude in the shell");
  expect(host.textContent).not.toContain("Click or type");
  await act(async () => host.querySelector("button")!.click());
  expect(relaunchTerminal).toHaveBeenCalledWith("n", claude, "resume");
  // Claude back in the shell: no card.
  await act(async () => root.render(<ResumeCard nodeId="n" payload={claude} status={{ state: "running" }} />));
  expect(host.textContent).toBe("");
});

it("is not offered while its terminal is being started again: its old process's exit is no stop, and a click would start a second one (review 12 Nov)", async () => {
  await render(payload);
  expect(host.querySelector("button")).not.toBeNull();
  // As relaunchSession does from its call until the new process is spawned.
  await act(async () => terminalStatusStore.getState().restart("n", 1));
  expect(host.textContent).toBe("");
  await act(async () => terminalStatusStore.getState().restart("n", -1));
  await act(async () => host.querySelector("button")!.click());
  expect(relaunchTerminal).toHaveBeenCalledTimes(1);
});

it("starts the terminal as it is once the question was answered", async () => {
  await render(payload);
  const moved = { ...payload, cwd: "C:/code/web" };
  workspacesStore.setState({ projectId: "p1", workspaces: [{ id: "w1", projectId: "p1" }] as never });
  answerStartsWith(async () => {
    keep(moved);
    return "start";
  });
  // An agent that loads a project's setup, so that it asks.
  keep({ ...payload, agent: "claude" });
  await act(async () => host.querySelector("button")!.click());
  answerStartsWith(null);
  expect(relaunchTerminal).toHaveBeenCalledExactlyOnceWith("n", moved, "new");
});

it("speaks English", async () => {
  await render({ ...payload, oneShot: true });
  expect(host.textContent).toContain("Click to run the command again");
});
