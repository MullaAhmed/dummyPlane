// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import type { Project } from "@/ipc/db";
import { projectsStore } from "@/store/projects";
import { installHooksNotice } from "./hooksNotice";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { warning: vi.fn(), error: vi.fn() }) }));

const project = (id: string) => ({ id, name: id, path: `/work/${id}`, missing: false }) as Project;
const open = (activeId: string | null) => projectsStore.setState({ projects: [project("a"), project("b")], activeId });
const told = () => vi.mocked(toast.warning).mock.calls.map(([, options]) => options?.description);

let offBy: Record<string, "project" | "user" | null>;
let stop: () => void;

beforeEach(() => {
  vi.mocked(toast.warning).mockClear();
  const settings = new Map<string, unknown>();
  mockIPC((cmd, args) => {
    const { key, value, project: path } = args as { key: string; value: unknown; project: string };
    if (cmd === "claude_hooks_off_by") return offBy[path] ?? null;
    if (cmd === "get_setting") return settings.get(key) ?? null;
    if (cmd === "set_setting") settings.set(key, value);
  });
  open(null);
});

afterEach(() => {
  stop();
  open(null);
  clearMocks();
});

it("says once for all that the hooks the user turned off are on", async () => {
  offBy = { "/work/a": "user", "/work/b": "user" };
  stop = installHooksNotice();
  open("a");
  await vi.waitFor(() => expect(told()).toEqual(["Your own ~/.claude settings turn them off: chats turn them on for the delete guard, terminals keep them off"]));
  await new Promise((done) => setTimeout(done, 20));
  open("b");
  open("a");
  await new Promise((done) => setTimeout(done, 20));
  expect(told()).toHaveLength(1);
});

it("says it once for each project whose settings turn them off, and nothing of the others", async () => {
  offBy = { "/work/a": "project" };
  open("a");
  stop = installHooksNotice();
  await vi.waitFor(() => expect(told()).toEqual(["This project's .claude settings turn them off, but the delete guard needs them"]));
  await new Promise((done) => setTimeout(done, 20));
  open("b");
  open("a");
  await new Promise((done) => setTimeout(done, 20));
  expect(told()).toHaveLength(1);
});
