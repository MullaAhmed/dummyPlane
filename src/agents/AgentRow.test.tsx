// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { NEW_MISSION } from "@/mission/mission";
import type { TerminalPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { AgentRow, useRowPill } from "./AgentRow";

vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const robin: TerminalPayload = { title: "Release", name: "Robin", agent: "claude", cwd: "C:/code", shell: "default", command: "", spawnedBy: "batman", task: "Run the release" };

beforeEach(() => {
  mockIPC(() => undefined);
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.setState({ statuses: {} });
  agentActivityStore.setState({ activities: {} });
});

afterEach(() => {
  clearMocks();
  document.body.innerHTML = "";
});

async function row(payload: TerminalPayload) {
  await nodesStore.getState().create("robin", { workspaceId: "w1", kind: "terminal", payload });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<AgentRow id="robin" />));
  return { host, unmount: () => act(async () => root.unmount()) };
}

it("says Manager on the row of a sub-agent its spawner opened as a manager, as its header does", async () => {
  const view = await row({ ...robin, coordinator: true });
  expect(view.host.querySelector("[data-coordinator]")?.textContent).toBe("Manager");
  expect(view.host.textContent).toContain("Robin");
  await view.unmount();
});

it("shows no badge on the row of a sub-agent that does the work, nor of a mission's Manager", async () => {
  const plain = await row(robin);
  expect(plain.host.querySelector("[data-coordinator]")).toBeNull();
  await plain.unmount();
  nodesStore.setState({ nodes: {} });
  const mission = await row({ ...robin, name: "Manager", title: "Manager · Auth", role: "manager", fleet: "chef", spawnedBy: undefined });
  expect(mission.host.querySelector("[data-coordinator]")).toBeNull();
  await mission.unmount();
});

it("goes quietly when its agent leaves the stores before the list does", async () => {
  const view = await row(robin);
  await act(async () => nodesStore.setState({ nodes: {} }));
  expect(view.host.textContent).toBe("");
  await view.unmount();
});

it("names the CLI after the agent only where a group mixes CLIs, and always in its hint", async () => {
  await nodesStore.getState().create("robin", { workspaceId: "w1", kind: "terminal", payload: robin });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<AgentRow id="robin" />));
  expect(host.querySelector("[data-agent-word]")).toBeNull();
  expect(host.textContent).toContain("Robin");
  expect(host.textContent).not.toContain("Claude");
  await act(async () => root.render(<AgentRow id="robin" showAgent />));
  // A word of its own after the CLI's mark, not run into the name.
  expect(host.querySelector("[data-agent-word]")!.textContent).toBe("Claude");
  // Cut where the row is full: whole, a long one ran into the state's word.
  expect(host.querySelector("[data-agent-word]")!.classList).toContain("truncate");
  expect(host.querySelector("[data-agent-work]")!.classList).toContain("shrink-9999");
  await act(async () => root.unmount());
});

it("opens its hint only for a row that cuts its name or its task", async () => {
  const view = await row(robin);
  const button = view.host.querySelector<HTMLButtonElement>("button")!;
  const part = button.querySelector<HTMLElement>(".truncate")!;
  const arrive = async () => {
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
      button.blur();
      button.focus();
    });
    return document.querySelector("[data-slot='tooltip-content']");
  };
  expect(await arrive()).toBeNull();
  Object.defineProperty(part, "scrollWidth", { configurable: true, get: () => 200 });
  Object.defineProperty(part, "clientWidth", { configurable: true, get: () => 100 });
  const hint = await arrive();
  expect(hint?.textContent).toContain("Robin · Claude · Release");
  expect(hint?.getAttribute("data-side")).toBe("left");
  await view.unmount();
});

it("leads with its status dot, then its CLI's mark and its name; the word of its state comes alone, at the end", async () => {
  terminalStatusStore.getState().set("robin", { state: "running" });
  agentActivityStore.getState().apply({ nodeId: "robin", activity: "waiting", since: 1 });
  const view = await row(robin);
  const button = view.host.querySelector("[data-agent-row] button")!;
  expect([...button.children].map((c) => c.tagName.toLowerCase())).toEqual(["span", "svg", "span", "span"]);
  expect(button.children[0].getAttribute("data-status")).toBe("waiting");
  expect(button.children[2].textContent).toBe("Robin");
  // What it works on, after its name.
  expect(button.children[3].hasAttribute("data-agent-work")).toBe(true);
  const status = view.host.querySelector("[data-row-actions]")!.previousElementSibling!;
  expect(status.firstElementChild!.textContent).toBe("Waiting");
  // One dot in the row, the leading one: the word has none of its own.
  expect(view.host.querySelectorAll("[data-status]")).toHaveLength(1);
  // The dot follows the state.
  await act(async () => agentActivityStore.getState().apply({ nodeId: "robin", activity: "working", since: 2 }));
  expect(button.children[0].getAttribute("data-status")).toBe("working");
  await view.unmount();
});

it("renders nothing for a node that is no terminal", async () => {
  await nodesStore.getState().create("robin", { workspaceId: "w1", kind: "fleet", payload: { name: "Atlas" } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<AgentRow id="robin" />));
  expect(host.innerHTML).toBe("");
  await act(async () => root.unmount());
});

/** The pill a row reads: the dot's tone and the word, as the node's own header reads them. */
function PillProbe({ id }: { id: string }) {
  const pill = useRowPill(id);
  return <p>{pill ? `${pill.label}` : "none"}</p>;
}

async function pillOf(id: string) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<PillProbe id={id} />));
  const text = host.textContent;
  await act(async () => root.unmount());
  return text;
}

it("reads a row's pill as its node's header does: an agent's, a console's, a Fleet's mission word, and none for a node it does not list", async () => {
  await nodesStore.getState().create("robin", { workspaceId: "w1", kind: "terminal", payload: robin });
  expect(await pillOf("robin")).toBe("Stopped");
  terminalStatusStore.getState().set("robin", { state: "running" });
  agentActivityStore.getState().apply({ nodeId: "robin", activity: "working", since: 1 });
  expect(await pillOf("robin")).toBe("Working");
  // A plain console runs commands, never an agent's turn: Working while one runs, Ready once quiet.
  await nodesStore.getState().create("console", { workspaceId: "w1", kind: "terminal", payload: { ...robin, name: "Console", agent: "shell" } });
  terminalStatusStore.getState().set("console", { state: "running" });
  agentActivityStore.getState().apply({ nodeId: "console", activity: "idle", since: 1 });
  expect(await pillOf("console")).toBe("Ready");
  // A Fleet at rest whose mission is under way says the mission's word, as its header does.
  await nodesStore.getState().create("atlas", { workspaceId: "w1", kind: "fleet", payload: { name: "Atlas", mission: { ...NEW_MISSION, name: "Auth", state: "en_cours", members: [] } as never } });
  terminalStatusStore.getState().set("atlas", { state: "running" });
  agentActivityStore.getState().apply({ nodeId: "atlas", activity: "idle", since: 1 });
  expect(await pillOf("atlas")).toBe("In progress");
  // A node that is neither: none.
  await nodesStore.getState().create("memo", { workspaceId: "w1", kind: "note", payload: { text: "a note" } as never });
  expect(await pillOf("memo")).toBe("none");
  expect(await pillOf("missing")).toBe("none");
});
