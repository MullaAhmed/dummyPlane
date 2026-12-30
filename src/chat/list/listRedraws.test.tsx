// @vitest-environment happy-dom
// First: it counts what React draws, and must be there before React is.
import { redraws } from "../testRedraws";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { shellStore } from "@/engine/roster";
import { applyShellItem, emptyShell } from "@/engine/shell";
import type { Project } from "@/ipc/db";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { ChatList } from "./ChatList";
import { useChatList } from "./useChatList";

vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.parse("2026-12-20T12:00:00.000Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const thread = (n: number) => ({ id: `chat-${n}`, projectId: "engine-p", title: `Chat ${n}`, status: "running", createdAt: ago(900 + n), updatedAt: ago(30), latestRunId: `run-${n}`, latestRunStartedAt: ago(100), lastVisitedAt: ago(1) });
const CHATS = 60;

function Listed() {
  const { shown, actions } = useChatList(null);
  return <ChatList shown={shown} actions={actions} />;
}

let root: Root;
let sequence = 1;
/** The engine's news of one chat, as its list sends them. */
const patch = (n: number, fields: object) =>
  redraws(() => act(async () => shellStore.setState(({ shell }) => ({ shell: applyShellItem(shell, { kind: "thread.patched", sequence: ++sequence, location: "active", threadId: `chat-${n}`, patch: fields }) }))));

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW });
  mockIPC(() => undefined);
  projectsStore.setState({ activeId: "p", projects: [{ id: "p", path: "C:/api" } as Project] });
  // The list is the canvas's agents: each chat has its card.
  workspacesStore.setState({ projectId: "p", activeId: null, workspaces: [{ id: "w", kind: "canvas", name: "w" } as unknown as Workspace] });
  const card = (i: number) => ({ workspaceId: "w", kind: "terminal", payload: { title: "", name: `Chat ${i}`, agent: "claude", cwd: "C:/api", shell: "default", command: "", engine: { threadId: `chat-${i}`, model: "m" } } }) as NodeRecord;
  nodesStore.setState({ nodes: Object.fromEntries(Array.from({ length: CHATS }, (_, i) => [`n${i}`, card(i)])) });
  const snapshot = { kind: "snapshot", snapshot: { snapshotSequence: 1, projects: [{ id: "engine-p", title: "api", workspaceRoot: "C:/api" }], threads: Array.from({ length: CHATS }, (_, i) => thread(i)) } };
  sequence = 1;
  shellStore.setState({ shell: applyShellItem(emptyShell, snapshot) });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<Listed />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  shellStore.setState({ shell: emptyShell });
  document.body.replaceChildren();
  vi.useRealTimers();
});

it("draws the one chat the engine has news of, once, and none of the others", async () => {
  expect(document.querySelectorAll("[data-chat-row]")).toHaveLength(CHATS);
  const drawn = await patch(7, { status: "completed", latestRunCompletedAt: ago(0) });
  expect([drawn.Listed, drawn.List, drawn.ChatListRow]).toEqual([1, 1, 1]);
  const row = document.querySelector('[data-chat-row="chat-7"]')!;
  expect(row.textContent).toContain("Ready");
  // It came back: it is the first of the list, moved there, the others left as they are.
  expect(document.querySelector("[data-chat-row]")).toBe(row);
});

it("draws nothing for news that concerns no chat of it", async () => {
  const drawn = await redraws(() => act(async () => shellStore.setState(({ shell }) => ({ shell: applyShellItem(shell, { kind: "cursor", sequence: ++sequence }) }))));
  expect(drawn).toEqual({});
});

it("draws again, as time goes by, the rows whose time reads otherwise, and only those", async () => {
  await patch(3, { latestRunStartedAt: ago(0.5) });
  // Half a minute on: "30 s" reads "1 min", and "1 h" reads the same.
  const drawn = await redraws(() => act(async () => vi.advanceTimersByTime(31_000)));
  expect(drawn.ChatListRow).toBe(1);
});

it("keeps the menus and hints of rows nobody is at out of the page", () => {
  expect(document.querySelectorAll("[data-row-actions]")).toHaveLength(0);
});

it("draws the one chat that got a pull request, with its mark, and none of the others", async () => {
  const link = { host: "github.com", repository: "example/example-project", number: 42, url: "https://github.com/example/example-project/pull/42", source: "agent", linkedAt: ago(1), stack: null, snapshot: null };
  const drawn = await patch(7, { pullRequests: [link] });
  expect(drawn.ChatListRow).toBe(1);
  expect(document.querySelector('[data-chat-row="chat-7"] [data-row-pull]')).not.toBeNull();
});
