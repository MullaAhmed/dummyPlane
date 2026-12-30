// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { sideStore, useSide } from "../side/sideStore";
import { readSource } from "@/theme/cssBlocks";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));
const page = vi.hoisted(() => ({ told: [] as { dp: string; around: Record<string, unknown> | null }[], press: (_what: string) => undefined as unknown }));
vi.mock("./bridge", async () => ({
  clientTiedStore: (await import("zustand")).createStore(() => ({ tied: true })),
  tellClient: (message: never) => void page.told.push(message),
  onAroundPress: (heard: (what: string) => unknown) => ((page.press = heard), () => undefined),
}));
const { AroundInPage } = await import("./Around");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;

function View({ nodeId, threadId }: { nodeId: string | null; threadId: string | null }) {
  return <AroundInPage nodeId={nodeId} threadId={threadId} side={useSide(1600, 500)} />;
}
const draw = (nodeId: string | null, threadId: string | null) => act(async () => root.render(<View nodeId={nodeId} threadId={threadId} />));
const last = () => page.told.at(-1)!.around;

beforeEach(async () => {
  mockIPC(() => undefined);
  page.told.length = 0;
  sideStore.setState({ open: false, tab: "notes" });
  nodesStore.setState({ nodes: {} });
  for (const [id, name] of [["quill", "Quill"], ["robin", "Robin"]]) {
    await nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { title: "", name, agent: "claude", cwd: "C:/api", shell: "default", command: "", engine: { threadId: id, model: "m" } } } as never);
  }
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  clearMocks();
});

it("gives the page's header the Edit of the agent on screen, and its press opens and closes the app's panel", async () => {
  await draw("quill", "quill");
  expect(last()).toMatchObject({ threadId: "quill", edit: { label: "Edit" }, open: null, more: "More actions" });
  await act(async () => void page.press("edit"));
  expect(last()).toMatchObject({ open: "edit" });
  await draw("robin", "robin");
  expect(last()).toMatchObject({ threadId: "robin", open: "edit" });
  await act(async () => void page.press("edit"));
  expect(last()).toMatchObject({ open: null });
});

it("offers nothing on a page of no agent: a new chat, or a thread with no card", async () => {
  await draw(null, null);
  expect(last()).toBeNull();
  await draw(null, "import:x");
  expect(last()).toBeNull();
});

it("puts no step in the corner: the steps are a row of the one menu, said by how far they are", async () => {
  await draw("quill", "quill");
  expect(last()).not.toHaveProperty("step");
  const patch = readSource("../t3/manifest.json");
  expect(patch).not.toContain("dp-around-step");
  for (const row of ["notes", "steps", "board", "edit"]) expect(patch).toContain(`bridge.aroundPress(\\"${row}\\")`);
  expect(patch).toContain("data-dp-around-more");
});

it("leaves the chat's title its room short of room: who waits is a dot", () => {
  const css = readSource("../t3/cohesive.css").replace(/\s+/g, " ");
  // How much room there is, t3/headerRoom.ts measures (its own test); what goes at each step is the stylesheet's.
  expect(css).toMatch(/\.dp-around:is\(\[data-dp-fit="3"\], \[data-dp-fit="4"\]\) \.dp-around-waiting span:not\(\.dp-around-dot\) \{ display: none; \}/);
});

it("is drawn by the page's header only where the app sends it, so a browser from elsewhere has no dead button", () => {
  const patch = readSource("../t3/manifest.json");
  expect(patch).toContain("{around.edit ? <DpAroundItem");
  expect(patch).toContain("if (!bridge || !around) return null;");
  // The bridge takes a press by its name: one it does not list is dropped.
  expect(readSource("chat/client/bridge.ts")).toMatch(/const AROUND[^;]*"edit"/);
});

it("leads to an agent that reported it is blocked, as to one that asks", async () => {
  workspacesStore.setState({ workspaces: [{ id: "w1", kind: "canvas", name: "w1" } as never] });
  await act(async () => nodesStore.getState().update("robin", { lastReport: { status: "blocked", summary: "Which key do I use?" } }));
  await draw("quill", "quill");
  expect(last()).toMatchObject({ waiting: { label: "Robin is blocked", hint: "Which key do I use?" } });
  // On its own chat, its card over the field says it.
  await draw("robin", "robin");
  expect(last()).not.toHaveProperty("waiting");
});
