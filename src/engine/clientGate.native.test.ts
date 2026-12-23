import { beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ native: true as boolean | null, opened: [] as [string, unknown][], card: true }));

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("./sessions", () => ({ connected: async () => ({ call: async () => ({ enableAgentBrowserAccess: true }) }) }));
vi.mock("./browser/backend", () => ({
  backendStore: { getState: () => ({ native: world.native }) },
  refreshBackend: async () => false,
}));
vi.mock("./browser/nativeRoutes", () => ({
  openInNative: async (threadId: string, url: unknown) => {
    world.opened.push([threadId, url]);
    return world.card;
  },
}));

const { judge } = await import("./clientGate");
const ask = (tag: string, payload: object) => judge({ id: 1, tag, command: null, threadId: "t-ada", about: "browser", payload: { threadId: "t-ada", projectId: "p1", ...payload } as never });

beforeEach(() => {
  world.native = true;
  world.opened = [];
  world.card = true;
});

describe("the gate, while the built-in browser is on", () => {
  it("never opens the engine's tab: the page's wish opens in the chat's own tab", async () => {
    const answer = await ask("preview.open", { url: "https://example.com/", runtime: "server" });
    expect(answer.kind).toBe("refuse");
    expect(world.opened).toEqual([["t-ada", "https://example.com/"]]);
  });

  it("refuses the engine's other browser calls, and a chat with no card opens nothing", async () => {
    for (const tag of ["preview.resize", "preview.adjust", "preview.reportStatus"]) expect((await ask(tag, {})).kind).toBe("refuse");
    world.card = false;
    expect((await ask("preview.open", { url: "https://example.com/" })).kind).toBe("refuse");
    expect(world.opened).toHaveLength(1);
  });

  it("lets the engine's browser answer when the built-in one is off, or read as off", async () => {
    world.native = false;
    expect((await ask("preview.open", { url: "https://example.com/" })).kind).toBe("pass");
    world.native = null; // read: refreshBackend says false
    expect((await ask("preview.open", { url: "https://example.com/" })).kind).toBe("pass");
    expect(world.opened).toEqual([]);
  });
});
