// @vitest-environment happy-dom
/** A browser that looks can do nothing else: whatever its page tries, nothing that acts leaves it, and none of the app's own start is in it. */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke, listen, setHost } from "@/host";
import { APP_EVENTS, WIRE_VERSION, type PageFrame } from "@/host/wire";
import { saveNode, setSetting } from "@/ipc/db";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { bootFollower } from "./boot";
import type { Told } from "./doc";
import { makeEdit } from "./edits";
import { followerHost } from "./host";
import { READS, SETTING_KEYS } from "./reads";
import { routeStore } from "./route";

const SRC = resolve(__dirname, "..");
/** Every command Rust registers. */
const COMMANDS = (() => {
  const lib = readFileSync(join(SRC, "../src-tauri/src/lib.rs"), "utf8");
  const from = lib.indexOf("generate_handler![");
  return [...lib.slice(from, lib.indexOf("])", from)).matchAll(/([a-z_0-9]+),?\s*$/gm)].map((found) => found[1]);
})();

describe("a command", () => {
  const call = vi.fn(async () => "done");
  const onEvent = vi.fn(() => () => undefined);
  const host = followerHost({ call, onEvent });
  beforeEach(() => {
    call.mockClear();
    onEvent.mockClear();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  it("that is no read is refused before anything is sent, every one the app has", async () => {
    expect(COMMANDS.length).toBeGreaterThan(250);
    for (const read of READS) expect(COMMANDS).toContain(read);
    for (const command of [...COMMANDS, "app_bridge_say", "made_up", "plugin:shell|open"].filter((one) => !READS.has(one))) {
      await expect(host.invoke(command, { projectId: "p", nodeId: "n" }), command).rejects.toMatchObject({ kind: "refused" });
    }
    expect(call).not.toHaveBeenCalled();
  });

  it("that reads is by its name one that changes nothing", () => {
    // A name that saves, starts, stops or answers has no place in the list, whoever adds it.
    const acts = /(^|_)(set|save|write|create|delete|remove|rename|open|close|move|spawn|kill|start|stop|send|reply|answer|commit|push|switch|discard|clear|keep|take|bind|install|update|allow|approve|turn|say|run|load_workspace)(_|$)/;
    expect([...READS].filter((command) => acts.test(command))).toEqual([]);
    expect(READS.size).toBeLessThan(20);
  });

  it("that reads goes with named arguments, and a setting only when it is how things look", async () => {
    expect(await host.invoke("studio_read", { projectId: "p", path: "a" })).toBe("done");
    await expect(host.invoke("studio_read", new Uint8Array([1]))).rejects.toMatchObject({ kind: "refused" });
    for (const key of ["memory.instructions", "webAccess.on", "agentPresets.p", "ui.activeProjectId"]) await expect(host.invoke("get_setting", { key })).rejects.toMatchObject({ kind: "refused" });
    for (const key of SETTING_KEYS) await host.invoke("get_setting", { key });
    expect(call).toHaveBeenCalledTimes(1 + SETTING_KEYS.size);
  });

  it("an agent asks for with a tool is never heard, so never answered", async () => {
    for (const name of ["mcp-call", "agent-prompt", "app-bridge-told", "chat-client-gate"]) await host.listen(name, () => undefined);
    expect(onEvent).not.toHaveBeenCalled();
    await host.listen(APP_EVENTS[0], () => undefined);
    expect(onEvent).toHaveBeenCalledTimes(1);
  });
});

/** The page's socket: what it sends is kept, and the window's words are said by hand. */
class Socket {
  readyState = 1;
  sent: PageFrame[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  send = (text: string) => void this.sent.push(JSON.parse(text) as PageFrame);
  close = () => (this.readyState = 3);
  say = (frame: object) => this.onmessage?.({ data: JSON.stringify(frame) });
  tell = (told: Told) => this.say({ t: "doc", body: told });
}

describe("a page that looks", () => {
  let socket: Socket;
  let stop: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    history.replaceState(null, "", "/app/p/c1");
    socket = new Socket();
    stop = bootFollower(() => socket as unknown as WebSocket);
    socket.say({ t: "hello", wire: WIRE_VERSION, page: 1, version: "1", rights: ["app"] });
    const tab = (id: string, name: string) => ({ id, projectId: "p", name, kind: "canvas" as const, folder: null });
    socket.tell({ topic: "places", epoch: "e", seq: 1, whole: [{ id: "p", name: "example-project", path: "C:/p", missing: false, tabs: [tab("c1", "One"), tab("c2", "Two")] }] });
    socket.tell({ topic: "nodes:p", epoch: "e", seq: 1, whole: { n: { workspaceId: "c1", kind: "note", payload: { text: "hi" } } } });
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
    setHost(followerHost({ call: async () => null, onEvent: () => () => undefined }));
  });

  const acting = () => socket.sent.filter((frame) => (frame.t === "call" ? !READS.has(frame.command) : frame.t !== "doc" || (frame.body as { ask?: unknown }).ask !== "sync"));

  it("saves nothing, even when a part of the app shared with the window tries to", async () => {
    expect(nodesStore.getState().nodes.n).toMatchObject({ payload: { text: "hi" } });
    const tries: Promise<unknown>[] = [
      nodesStore.getState().create("m", { workspaceId: "c1", kind: "note", payload: { text: "mine" } }),
      saveNode("n", "c1", "note", "{}"),
      setSetting("ui.theme", "calm"),
      workspacesStore.getState().rename("c1", "Mine"),
      invoke("create_workspace", { projectId: "p", name: "Mine", kind: "canvas" }),
      projectsStore.getState().open("other"),
      invoke("save_scene", { workspaceId: "c1", elementsJson: "[]", appStateJson: "{}", nodeIds: [] }),
      invoke("mcp_reply", { id: 1, result: "ok" }),
      invoke("pty_spawn", { nodeId: "n" }),
      invoke("engine_start"),
      listen("mcp-call", () => undefined),
    ].map((one) => Promise.resolve(one).catch(() => undefined));
    nodesStore.getState().update("n", { text: "changed" });
    await vi.advanceTimersByTimeAsync(10_000);
    await Promise.all(tries);
    expect(socket.sent.length).toBeGreaterThan(0);
    expect(acting()).toEqual([]);
  });

  it("changes a card by one edit that names it, and by nothing else that leaves the page", async () => {
    socket.sent = [];
    void makeEdit("cardMove", { nodeId: "b", cardId: "k", columnId: "done", before: null });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(acting()).toEqual([{ t: "edit", id: expect.any(String) as string, edit: "cardMove", args: { nodeId: "b", cardId: "k", columnId: "done", before: null } }]);
  });

  it("goes to another canvas by itself: it asks for that one, and tells the window nothing", async () => {
    socket.sent = [];
    routeStore.setState({ projectId: "p", canvasId: "c2", page: null, threadId: null }, true);
    expect(socket.sent).toEqual([{ t: "doc", body: { ask: "sync", epoch: "e", topics: expect.objectContaining({ "canvas:c2": null }) as object } }]);
    expect(acting()).toEqual([]);
  });
});

/** Every file the page can load, by the imports that stay after the build; those loaded later too. */
function reached(entry: string): Set<string> {
  const found = new Set<string>();
  const queue = [join(SRC, entry)];
  const fileOf = (from: string, spec: string) => {
    if (!/^(@\/|\.)/.test(spec)) return null;
    const base = spec.startsWith("@/") ? join(SRC, spec.slice(2)) : resolve(dirname(from), spec);
    return ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map((end) => base + end).find((file) => existsSync(file) && statSync(file).isFile()) ?? null;
  };
  while (queue.length > 0) {
    const file = queue.pop()!;
    const name = relative(SRC, file).replace(/\\/g, "/");
    if (found.has(name)) continue;
    found.add(name);
    if (!/\.tsx?$/.test(file)) continue;
    const text = readFileSync(file, "utf8");
    const named = [...text.matchAll(/^(?:import|export)\s+(?!type\b)([^;"]*?)(?:\bfrom\s*)?"([^"]+)"/gm)].filter(([, names]) => {
      const list = /^\{([^}]*)\}\s*$/.exec(names.trim());
      return !list || list[1].split(",").some((one) => one.trim() !== "" && !one.trim().startsWith("type "));
    });
    const later = [...text.matchAll(/\bimport\("([^"]+)"\)/g)];
    for (const spec of [...named.map((one) => one[2]), ...later.map((one) => one[1])]) {
      const next = fileOf(file, spec);
      if (next) queue.push(next);
    }
  }
  return found;
}

it("holds none of the app's start, of what answers an agent, launches, stops, or repairs a canvas", () => {
  const files = reached("follower/main.tsx");
  // The reader follows what it must: a page loaded at once, one loaded later, and a part shared with the window.
  for (const known of ["follower/boot.ts", "follower/FollowerCanvas.tsx", "canvas/overlay/GroupBackdrops.tsx"]) expect(files).toContain(known);
  const ACTS = /^(app\/(boot|close|forget)\.ts|App\.tsx|main\.tsx|mcp\/(router|quickNoteSeed)\.ts|mission\/(launch|land|stop|events|queue|closeWatch|restore|cleanup|overnight)\.ts|autonomy\/|leader\/|worktrees\/cleanup\/|canvas\/(Canvas\.tsx|eraserGuard\.ts|removalGuard\.ts)|agents\/(terminals|launchAgent|broadcast|foldWatch|idleStop|wireUpkeep|sceneAccess)\.ts|nodes\/terminal\/(registry|session|autostart)\.ts|engine\/(link|sessions|chatSession|clientGate)\.ts|webAccess\/store\.ts)/;
  expect([...files].filter((file) => ACTS.test(file))).toEqual([]);
});
