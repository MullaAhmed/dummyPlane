// @vitest-environment happy-dom
/*
 * The agent tools of the built-in browser (`browserTools.ts`) against the REAL host, guard proxy and commands: the tools
 * run as the app runs them (through the MCP router), and `@/ipc/nativeBrowser` is answered by the browser-check binary
 * (`src-tauri/src/bin/browser-check.rs`, feature `browser-check`), which calls the very `browser_native_*` commands and
 * hands back their events as the host emitted them. Off unless BROWSER_CHECK_CTL names the binary's `ctl.json`; the
 * page server of the check (`D:/temp/round-3/native-browser/real/site/pages.mjs`, port 4620) must be up.
 *
 *   BROWSER_CHECK_CTL=D:/temp/round-3/native-browser/real/run/ctl.json node node_modules/vitest/vitest.mjs run src/mcp/browserTools.live.test.ts
 */
import fs from "node:fs";
import http from "node:http";
import { mockIPC } from "@tauri-apps/api/mocks";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { canvasStore } from "@/canvas/canvasStore";
import type { NativeBrowserEvent, NativeCdpEvent } from "@/ipc/nativeBrowser";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { resetBrowserTools } from "./browserTools";
import { answer } from "./router";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/agentPresets/launch", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agentPresets/launch")>()), projectOfNode: vi.fn(() => Promise.resolve("p1")) }));

const CTL = process.env.BROWSER_CHECK_CTL;
const PAGES = "http://127.0.0.1:4620";
const PROJECT = "D:/temp/round-3/native-browser/real/projects/tools";

// ---- The binary's control port ---------------------------------------------------------------------------------

const control = CTL ? (JSON.parse(fs.readFileSync(CTL, "utf8")) as { port: number; token: string }) : { port: 0, token: "" };

function post(body: object): Promise<any> {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const request = http.request({ host: "127.0.0.1", port: control.port, method: "POST", headers: { "x-token": control.token, "content-length": Buffer.byteLength(data) } }, (response) => {
      let text = "";
      response.on("data", (chunk) => (text += chunk));
      response.on("end", () => {
        try {
          resolve(JSON.parse(text));
        } catch (error) {
          reject(error);
        }
      });
    });
    request.on("error", reject);
    request.end(data);
  });
}

/** One command of the contract: its result, or what `AppError` would throw. */
async function raw<T>(cmd: string, args: object = {}): Promise<T> {
  const r = await post({ m: "raw", cmd, args });
  if (r.error) throw Object.assign(new Error(r.error.message ?? String(r.error)), { kind: r.error.kind });
  return r.result as T;
}

// ---- The events, fetched as they come -------------------------------------------------------------------------

const browserHandlers = new Set<(e: NativeBrowserEvent) => void>();
const cdpHandlers = new Set<(e: NativeCdpEvent) => void>();
const seenBrowser: NativeBrowserEvent[] = [];
let polling = false;
let stopped = false;
let eventsSeen = 0;

async function poll() {
  if (polling) return;
  polling = true;
  eventsSeen = ((await post({ m: "events", since: 1e9 })) as { n: number }).n;
  while (!stopped) {
    const { n, items } = (await post({ m: "events", since: eventsSeen })) as { n: number; items: { ch: string; payload: any }[] };
    eventsSeen = n;
    for (const item of items) {
      if (item.ch === "browser-native") {
        seenBrowser.push(item.payload);
        for (const f of browserHandlers) f(item.payload);
      } else for (const f of cdpHandlers) f(item.payload);
    }
    await new Promise((r) => setTimeout(r, 15));
  }
}

const nb = vi.hoisted(() => ({ api: {} as Record<string, (...args: any[]) => unknown> }));
vi.mock("@/ipc/nativeBrowser", () => ({
  nativeBrowserAvailable: () => nb.api.available(),
  nativeOpen: (...a: unknown[]) => nb.api.open(...a),
  nativeTabs: (...a: unknown[]) => nb.api.tabs(...a),
  nativeClose: (...a: unknown[]) => nb.api.close(...a),
  nativeNavigate: (...a: unknown[]) => nb.api.navigate(...a),
  nativeHistory: (...a: unknown[]) => nb.api.history(...a),
  nativePlace: (...a: unknown[]) => nb.api.place(...a),
  nativeDialog: (...a: unknown[]) => nb.api.dialog(...a),
  nativeTicket: (...a: unknown[]) => nb.api.ticket(...a),
  nativeFrameAllowed: (...a: unknown[]) => nb.api.frameAllowed(...a),
  nativeCdp: (...a: unknown[]) => nb.api.cdp(...a),
  nativeCdpSubscribe: (...a: unknown[]) => nb.api.subscribe(...a),
  onNativeBrowser: async (f: (e: NativeBrowserEvent) => void) => {
    browserHandlers.add(f);
    void poll();
    return () => browserHandlers.delete(f);
  },
  onNativeCdp: async (f: (e: NativeCdpEvent) => void) => {
    cdpHandlers.add(f);
    void poll();
    return () => cdpHandlers.delete(f);
  },
}));

// The same calls and argument names as `src/ipc/nativeBrowser.ts`.
Object.assign(nb.api, {
  available: () => raw("browser_native_available"),
  open: (threadId: string, projectFolder: string, url?: string, openedByAgent = false, call?: string) => raw("browser_native_open", { threadId, projectFolder, url, openedByAgent, call }),
  tabs: (threadId: string) => raw("browser_native_tabs", { threadId }),
  close: (tabId: string) => raw("browser_native_close", { tabId }),
  navigate: (tabId: string, url: string) => raw("browser_native_navigate", { tabId, url }),
  history: (tabId: string, action: string) => raw("browser_native_history", { tabId, action }),
  place: (tabId: string, mode: string, rect?: object) => raw("browser_native_place", { tabId, mode, rect }),
  dialog: (tabId: string, dialogId: string, accept: boolean, text?: string) => raw("browser_native_dialog", { tabId, dialogId, accept, text }),
  frameAllowed: (tabId: string, url: string) => raw("browser_native_frame_allowed", { tabId, url }),
  ticket: (tabId: string, tool: string, call?: string) => raw("browser_native_ticket", { tabId, tool, call }),
  cdp: (tabId: string, method: string, params: object = {}, session?: string, ticket?: string) => raw("browser_native_cdp", { tabId, method, params, session, ticket }),
  subscribe: (tabId: string, methods: string[]) => raw("browser_native_cdp_subscribe", { tabId, methods }),
});

// ---- The calls ---------------------------------------------------------------------------------------------------

/** The guard's hook, as the app runs it before an agent's call: the page the tab is on now is the one judged. */
const judge = (tabId: unknown, tool = "browser_check", callId = "check-call") =>
  typeof tabId === "string" && tabId ? post({ m: "judge", tabId: tabId.trim(), tool, call: callId }) : undefined;
let calls = 0;

/** `callId`: the call's id (Claude Code's toolUseId), which the guard's ticket and the tool's spend share. */
const call = async (nodeId: string, name: string, args: Record<string, unknown> = {}, judged = true, callId = `tu-${++calls}`) => {
  if (judged) await judge(args.tabId, name, callId);
  const result = (await answer({ callId: 1, nodeId, method: "tools/call", params: { name, arguments: args, _meta: { "claudecode/toolUseId": callId } } })) as { content: { type: string; text?: string }[]; isError?: boolean };
  return { text: result.content.map((c) => c.text ?? `<${c.type}>`).join("\n"), content: result.content, refused: result.isError === true };
};

/** The ref (e1, e2...) of the first outline line that matches. */
const refOf = (outline: string, pattern: RegExp): string => {
  const line = outline.split("\n").find((l) => pattern.test(l));
  const ref = line?.match(/\be\d+\b/)?.[0];
  if (!ref) throw new Error(`no ref for ${pattern} in:\n${outline}`);
  return ref;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const results: { name: string; ok: boolean; detail: string }[] = [];

describe.skipIf(!CTL)("the agent tools, on the real host", () => {
  let tabId = "";

  beforeAll(async () => {
    mockIPC(() => undefined);
    workspacesStore.setState({ activeId: "w1" });
    canvasStore.setState({ api: { getSceneElements: () => [], getSceneElementsIncludingDeleted: () => [] } as never });
    projectsStore.setState({ projects: [{ id: "p1", path: PROJECT, name: "tools", lastOpenedAt: 1, missing: false }] as never });
    await nodesStore.getState().create("ada", { workspaceId: "w1", kind: "terminal", payload: { title: "", name: "ada", agent: "claude", cwd: PROJECT, shell: "default", command: "", engine: { threadId: "t-ada", model: "m" } } as never });
    resetBrowserTools();
  });

  afterAll(async () => {
    stopped = true;
    await raw("browser_native_close_chat", { threadId: "t-ada" }).catch(() => undefined);
    fs.writeFileSync(`${process.env.BROWSER_CHECK_OUT ?? "D:/temp/round-3/native-browser/real/out/agent"}/tools-results.json`, JSON.stringify(results, null, 1));
  });

  const step = (name: string, run: () => Promise<string>) =>
    it(name, async () => {
      try {
        const detail = await run();
        results.push({ name, ok: true, detail });
      } catch (error) {
        results.push({ name, ok: false, detail: String((error as Error).message).slice(0, 400) });
        throw error;
      }
    }, 30_000);

  const evaluate = async (expression: string) => (await call("ada", "browser_evaluate", { tabId, expression })).text;

  step("the tools are offered (browser_native_available)", async () => {
    const r = await call("ada", "browser_tabs");
    expect(r.refused).toBe(false);
    return r.text;
  });

  step("browser_open: a tab of the chat, parked, on the page", async () => {
    const r = await call("ada", "browser_open", { url: `${PAGES}/t/agent` });
    expect(r.refused).toBe(false);
    tabId = r.text.match(/nb-[0-9a-f]+/)?.[0] ?? "";
    expect(tabId).not.toBe("");
    // The guard judges a call on the page the tab shows then: let it load first.
    await sleep(1500);
    expect((await call("ada", "browser_tabs")).text).toContain("agent page");
    return r.text;
  });

  step("browser_tabs: lists it", async () => {
    const r = await call("ada", "browser_tabs");
    expect(r.text).toContain(tabId);
    expect(r.text).toContain("/t/agent");
    return r.text;
  });

  let outline = "";
  step("browser_snapshot: the page's tree with refs, and the cross-origin iframe's under its element", async () => {
    // The frame is another site (localhost:4621): the person allowed it for this project.
    await post({ m: "allow", folder: PROJECT, site: "localhost:4621" });
    await sleep(600);
    const r = await call("ada", "browser_snapshot", { tabId });
    outline = r.text;
    expect(outline).toMatch(/textbox "your name"/);
    expect(outline).toMatch(/button "Go"/);
    expect(outline).toMatch(/button "Inner"/);
    return `${outline.split("\n").length} lines`;
  });

  step("browser_act type + click: types a name, clicks Go", async () => {
    const box = refOf(outline, /textbox "your name"/);
    const go = refOf(outline, /button "Go"/);
    expect((await call("ada", "browser_act", { tabId, action: "click", ref: box })).refused).toBe(false);
    expect((await call("ada", "browser_act", { tabId, action: "type", ref: box, text: "Alice" })).refused).toBe(false);
    expect((await call("ada", "browser_act", { tabId, action: "click", ref: go })).refused).toBe(false);
    const h = await evaluate("document.getElementById('h').textContent");
    expect(h).toBe("Clicked: Alice");
    return h;
  });

  step("browser_act press: a key in the field", async () => {
    const box = refOf(outline, /textbox "your name"/);
    await call("ada", "browser_act", { tabId, action: "click", ref: box });
    const r = await call("ada", "browser_act", { tabId, action: "press", key: "Backspace" });
    expect(r.refused).toBe(false);
    const v = await evaluate("document.getElementById('name').value");
    expect(v).toBe("Alic");
    return v;
  });

  step("browser_act scroll", async () => {
    const r = await call("ada", "browser_act", { tabId, action: "scroll", deltaY: 1200, x: 900, y: 500 });
    expect(r.refused).toBe(false);
    await sleep(500);
    const y = Number(await evaluate("scrollY"));
    expect(y).toBeGreaterThan(0);
    await evaluate("scrollTo(0,0)");
    return `scrollY ${y}`;
  });

  step("browser_act hover", async () => {
    const go = refOf(outline, /button "Go"/);
    const r = await call("ada", "browser_act", { tabId, action: "hover", ref: go });
    expect(r.refused).toBe(false);
    return r.text;
  });

  step("browser_evaluate", async () => {
    const r = await evaluate("[1,2,3].map(x=>x*2).join('-') + ' ' + document.title");
    expect(r).toBe("2-4-6 agent page");
    return r;
  });

  step("browser_wait_for: text and selector", async () => {
    const r = await call("ada", "browser_wait_for", { tabId, text: "Clicked: Alice", selector: "#go", timeoutMs: 3000 });
    expect(r.refused).toBe(false);
    return r.text;
  });

  step("browser_screenshot: a picture of the page", async () => {
    const r = await call("ada", "browser_screenshot", { tabId });
    expect(r.content.some((c) => c.type === "image")).toBe(true);
    return r.text.split("\n")[0];
  });

  step("browser_snapshot + act: type into the iframe's input and click its button (another site)", async () => {
    const snap = (await call("ada", "browser_snapshot", { tabId })).text;
    const input = refOf(snap, /textbox "inner input"/);
    const button = refOf(snap, /button "Inner"/);
    await call("ada", "browser_act", { tabId, action: "click", ref: input });
    await call("ada", "browser_act", { tabId, action: "type", ref: input, text: "bob" });
    await call("ada", "browser_act", { tabId, action: "click", ref: button });
    await sleep(300);
    const after = (await call("ada", "browser_snapshot", { tabId })).text;
    expect(after).toContain("inner clicked: bob");
    return "inner clicked: bob";
  });

  for (const [id, label, accept, text, expected] of [
    ["al", "alert", true, undefined, "alert done"],
    ["cf", "confirm (accepted)", true, undefined, "confirm:true"],
    ["pr", "prompt (answered)", true, "Zed", "prompt:Zed"],
    ["cf", "confirm (declined)", false, undefined, "confirm:false"],
  ] as const) {
    step(`browser_dialog: the page's ${label}`, async () => {
      const snap = (await call("ada", "browser_snapshot", { tabId })).text;
      const button = refOf(snap, new RegExp(`button "${id === "al" ? "alert" : id === "cf" ? "confirm" : "prompt"}"`));
      const click = await call("ada", "browser_act", { tabId, action: "click", ref: button });
      expect(click.text).toMatch(/dialog|alert|confirm|prompt/i);
      const answered = await call("ada", "browser_dialog", { tabId, accept, text });
      expect(answered.refused).toBe(false);
      await sleep(300);
      const h = await evaluate("document.getElementById('h').textContent");
      expect(h).toBe(expected);
      return `${click.text.split("\n").pop()} -> ${h}`;
    });
  }

  step("a download the page starts is told to the agent, and waits for the person's yes", async () => {
    const snap = (await call("ada", "browser_snapshot", { tabId })).text;
    const link = refOf(snap, /link "download a file"/);
    const click = await call("ada", "browser_act", { tabId, action: "click", ref: link });
    await sleep(600);
    const asked = seenBrowser.filter((e) => e.kind === "download" && e.download.state === "asked");
    expect(asked.length).toBeGreaterThan(0);
    expect(click.text.toLowerCase()).toContain("download");
    const last = asked[asked.length - 1] as Extract<NativeBrowserEvent, { kind: "download" }>;
    await raw("browser_native_download", { tabId, downloadId: last.download.downloadId, allow: true });
    await sleep(1500);
    const done = seenBrowser.some((e) => e.kind === "download" && e.download.state === "completed");
    expect(done).toBe(true);
    return click.text.split("\n").pop() ?? "";
  });

  step("window.open becomes a second tab of the chat (opener kept); browser_close closes it", async () => {
    const snap = (await call("ada", "browser_snapshot", { tabId })).text;
    const button = refOf(snap, /button "window.open"/);
    await call("ada", "browser_act", { tabId, action: "click", ref: button });
    await sleep(1500);
    const list = (await call("ada", "browser_tabs")).text;
    const ids = [...list.matchAll(/nb-[0-9a-f]+/g)].map((m) => m[0]);
    expect(new Set(ids).size).toBe(2);
    const popup = ids.find((x) => x !== tabId) ?? "";
    expect(await (async () => (await call("ada", "browser_evaluate", { tabId: popup, expression: "document.getElementById('p').textContent" })).text)()).toBe("popup; opener: true");
    expect((await call("ada", "browser_close", { tabId: popup })).refused).toBe(false);
    return list;
  });

  step("browser_resize and browser_navigate (url, back, reload)", async () => {
    expect((await call("ada", "browser_resize", { tabId, width: 800, height: 600 })).refused).toBe(false);
    expect(await evaluate("innerWidth")).toBe("800");
    const nav = await call("ada", "browser_navigate", { tabId, url: `${PAGES}/t/popup` });
    expect(nav.refused).toBe(false);
    expect(await evaluate("document.title")).toBe("popup");
    expect((await call("ada", "browser_navigate", { tabId, action: "back" })).refused).toBe(false);
    await sleep(500);
    expect(await evaluate("document.title")).toBe("agent page");
    expect((await call("ada", "browser_navigate", { tabId, action: "reload" })).refused).toBe(false);
    return nav.text;
  });

  step("M2: approved on page A, the page moves itself to B, then browser_evaluate: refused, nothing runs on B", async () => {
    const opened = await call("ada", "browser_open", { url: `http://public.test:4620/t/jump?to=${encodeURIComponent("http://other.test:4620/t/popup")}` }, false);
    const id = opened.text.match(/nb-[0-9a-f]+/)?.[0] ?? "";
    expect(id).not.toBe("");
    await judge(id, "browser_evaluate", "m2-eval"); // the person (or the guard) approved a script on page A
    await sleep(2800); // the page moves itself to B while the question waits
    const ran = await call("ada", "browser_evaluate", { tabId: id, expression: "document.title='PWNED'" }, false, "m2-eval");
    expect(ran.refused).toBe(true);
    // What B says now, read by the check itself (its own call, judged on B, its ticket spent).
    await judge(id, "browser_check", "m2-read");
    const ticket = await raw<{ ticket: string } | null>("browser_native_ticket", { tabId: id, tool: "browser_check", call: "m2-read" });
    const title = (await raw<{ result: { value: string } }>("browser_native_cdp", { tabId: id, method: "Runtime.evaluate", params: { expression: "location.origin + ' ' + document.title", returnByValue: true }, ticket: ticket?.ticket })) as unknown as { result: { value: string } };
    expect(title.result.value).toBe("http://other.test:4620 popup");
    // Judged on B itself, the same call is allowed: the refusal was about the page, not the tool.
    const again = await call("ada", "browser_evaluate", { tabId: id, expression: "document.title" });
    expect(again.refused).toBe(false);
    await call("ada", "browser_close", { tabId: id }, false);
    return `${ran.text.split("\n")[0]} | B: ${title.result.value}`;
  });

  step("another chat's tab is refused", async () => {
    const r = await call("ada", "browser_evaluate", { tabId: "nb-0000", expression: "1" });
    expect(r.refused).toBe(true);
    return r.text;
  });

  step("browser_close: the tab is gone", async () => {
    expect((await call("ada", "browser_close", { tabId })).refused).toBe(false);
    const list = (await call("ada", "browser_tabs")).text;
    expect(list).not.toContain(tabId);
    return list;
  });
});
