// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { openSettings } from "@/settings/settingsStore";
import { runPluginAction, type PluginAction, type PluginResult, type Where } from "./ipc";
import { usePlugins } from "./pluginsStore";

/** What a toast says of a change of the plugins made while its page is not on screen (docs/design-system.md, Alerts). */

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("./ipc", async (importOriginal) => ({ ...(await importOriginal<typeof import("./ipc")>()), listPlugins: vi.fn(async () => ({ plugins: [], marketplaces: [] })), runPluginAction: vi.fn() }));
vi.mock("./pluginRestart", () => ({ notePluginChange: vi.fn() }));
vi.mock("@/settings/settingsStore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/settings/settingsStore")>()), openSettings: vi.fn() }));

const where = { cli: "claude", projectId: "p1" } as Where;
const install = { do: "install", id: "superpowers@official", place: "everywhere" } as unknown as PluginAction;
const run = (result: Partial<PluginResult> & { status: PluginResult["status"] }) => {
  vi.mocked(runPluginAction).mockResolvedValueOnce(result as PluginResult);
  return usePlugins.getState().run(where, install);
};
type Shown = { title: string; type?: string; description?: unknown; duration?: number; action?: { label: string; onClick: () => void } };
const shown = () => toast.getToasts().filter((t) => !("dismiss" in t && t.dismiss)) as unknown as Shown[];

beforeEach(() => usePlugins.setState({ shown: false, problem: {}, busy: {} }));
afterEach(() => {
  toast.dismiss();
  vi.clearAllMocks();
});

it("says what was done in a few words, as news that leaves by itself", async () => {
  await run({ status: "done", unsetOptions: 2 } as never);
  expect(shown()[0]).toMatchObject({ title: "superpowers installed", type: "success", description: "2 options to fill in on its page" });
  expect(shown()[0].duration).toBeUndefined();
});

it("keeps a plugin that waits for the person's go-ahead until they are on its page, with Show to get there", async () => {
  await run({ status: "needsTerminal", command: "curl x | sh" } as never);
  expect(shown()[0]).toMatchObject({ title: "superpowers needs your go-ahead", description: "It installs by running a command", duration: Infinity });
  shown()[0].action!.onClick();
  expect(openSettings).toHaveBeenCalledWith("plugins");
  expect(shown()).toHaveLength(1);
  // The section on screen says it itself.
  usePlugins.setState({ shown: true });
  expect(shown()).toHaveLength(0);
});

it("says nothing while the page is on screen: it says a problem itself", async () => {
  usePlugins.setState({ shown: true });
  await run({ status: "failed", reason: "offline", message: "ENOTFOUND" } as never);
  expect(shown()).toHaveLength(0);
});
