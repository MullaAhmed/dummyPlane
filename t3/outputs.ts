// The outputs agents show with show_output, in the conversation where they showed them.
//
// The page knows a thread's calls (their title and program are in its history), not which output each made or changed: the engine
// keeps a tool's answer out of the history. The app reads it and says so, with the output as its node holds it now
// (src/chat/client/outputs.ts). So an output stands once, at the first call that showed it, and a later call changes that one block;
// the other calls stay the page's grey lines, as every call does until the app has answered.
//
// In a browser of web access the app says nothing of outputs: the block is drawn from the thread's own calls, which that browser
// reads anyway, its buttons off (`guessed`).
//
// What draws them (src/outputPage: OpenUI's kit in the app's look) is a script of the page's own, loaded with the first block.
import type { OutputDoors, OutputLook, OutputState, OutputView } from "../src/outputPage/shown";

/** The place a block takes among the page's rows: the page's own row for a page an agent renders (`HtmlRenderReference`), by an id it never makes. */
export interface Place {
  readonly attachmentId: string;
  readonly title: string;
  readonly height: number;
}
export const PLACE = "dp-output:";

/** What is read of the page's projected turn item. */
export interface Row {
  readonly sourceThreadId?: string;
  readonly sourceItemId?: string;
  readonly item: { readonly id: string; readonly type: string; readonly status?: string; readonly toolName?: string | null; readonly toolSource?: { readonly key?: string } | null; readonly input?: unknown };
}

/** A finished call of show_output, by the name each CLI gives the tool (as src/chat/client/outputs.ts `isShowOutput`). */
export function isShowOutput({ item }: Row): boolean {
  if (item.type !== "dynamic_tool" || item.status !== "completed" || typeof item.toolName !== "string") return false;
  return /(?:^|[^a-z])dummyplane[^a-z]+show_output$/.test(item.toolName) || (item.toolSource?.key === "mcp:dummyplane" && item.toolName === "show_output");
}

interface Args {
  title: string;
  ui: string | null;
  output: string;
  fresh: boolean;
}
function argsOf(input: unknown): Args {
  const outer = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  // Codex wraps them.
  const args = (typeof outer.arguments === "object" && outer.arguments !== null ? outer.arguments : outer) as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  return { title: text(args.title).trim(), ui: typeof args.ui === "string" ? args.ui : null, output: text(args.output).trim().replace(/^dummyplane:\/\/output\//, ""), fresh: args.new === true || args.new === "true" };
}

/** What a thread's calls showed, told from the calls alone: each block's first call, and its last title and program. */
export function guessed(rows: readonly Row[]): Map<string, { key: string; title: string; ui: string | null }> {
  const blocks = new Map<string, { key: string; title: string; ui: string | null }>();
  const byId = new Map<string, string>();
  let latest: string | undefined;
  for (const row of rows) {
    if (!isShowOutput(row)) continue;
    const { title, ui, output, fresh } = argsOf(row.item.input);
    // An id named for the first time: the output it names is told by its title, or is one shown elsewhere.
    const named = output ? (byId.get(output) ?? [...blocks.values()].findLast((block) => block.title === title)?.key ?? row.item.id) : undefined;
    const key: string = named ?? (fresh || latest === undefined ? row.item.id : latest);
    if (output) byId.set(output, key);
    latest = key;
    blocks.set(key, { key, title, ui });
  }
  return blocks;
}

interface Block {
  host: HTMLElement;
  /** Where it stands now; null while its row is scrolled away. */
  at: HTMLElement | null;
  title: string;
  drawn?: { show(view: OutputView): void; end(): void };
}

type Drawer = { draw(host: HTMLElement, view: OutputView, doors: OutputDoors): { show(view: OutputView): void; end(): void }; setLook(look: OutputLook): void };

/** Blocks out of the page kept as they were left (an open tab, a chart drawn), the latest. */
const KEPT = 12;
/** A question that failed is asked again after this. */
const AGAIN_MS = 4000;

interface Host {
  win: Window & typeof globalThis;
  tell: (message: Record<string, unknown>) => void;
  /** Web access: nobody answers. */
  remote: boolean;
  /** What says where blocks stand changed: the timeline is read again. */
  changed: () => void;
  load: () => Promise<Drawer>;
}

export function outputsOf({ win, tell, remote, changed, load }: Host) {
  /** Call → the output it made or changed; null: none (refused). */
  const made = new Map<string, string | null>();
  const states = new Map<string, OutputState>();
  const asked = new Set<string>();
  const waiting = new Map<string, string[]>();
  let connected = false;
  const blocks = new Map<string, Block>();
  const places = new Map<string, { said: string; map: ReadonlyMap<string, Place> }>();
  const images = new Map<number, { ok: (frame: ArrayBuffer | number[]) => void; no: (error: unknown) => void }>();
  let asks = 0;
  let look: OutputLook | null = null;
  let drawer: Drawer | null = null;
  let loading: Promise<void> | null = null;

  const flush = () => {
    if (!connected) return;
    for (const [threadId, items] of waiting) tell({ outputs: { threadId, items } });
    waiting.clear();
  };
  const ask = (row: Row) => {
    if (asked.has(row.item.id)) return;
    asked.add(row.item.id);
    const threadId = row.sourceThreadId;
    if (!threadId) return;
    if (waiting.size === 0) queueMicrotask(flush);
    waiting.set(threadId, [...(waiting.get(threadId) ?? []), row.sourceItemId ?? row.item.id]);
  };

  const viewOf = (id: string, title: string): OutputView => ({ id, title, state: states.get(id) ?? null, ...(remote ? { asShown: true } : {}) });

  function doorsOf(id: string): OutputDoors {
    const link = (url: string) => {
      // The app opens it, in the person's browser. In web access this is that browser.
      if (!remote) tell({ output: { id, press: "link", url } });
      else if (/^https?:\/\//i.test(url)) win.open(url, "_blank", "noopener,noreferrer");
    };
    if (remote) return { link };
    return {
      link,
      send: (message, label) => tell({ output: { id, press: "send", message, label } }),
      openTab: () => tell({ output: { id, press: "tab" } }),
      showOnCanvas: () => tell({ output: { id, press: "canvas" } }),
      image: (path) =>
        new Promise((ok, no) => {
          asks += 1;
          images.set(asks, { ok, no });
          tell({ output: { id, press: "image", path, ask: asks } });
        }),
    };
  }

  function drawIn(id: string, block: Block) {
    if (!drawer) {
      loading ??= load().then(
        (loaded) => {
          drawer = loaded;
          if (look) loaded.setLook(look);
          for (const [each, one] of blocks) drawIn(each, one);
        },
        (error: unknown) => {
          // Its title stands; the next block asks again.
          loading = null;
          console.warn("outputs are not drawn", error);
        },
      );
      return;
    }
    if (block.drawn || !states.has(id)) return;
    block.host.replaceChildren();
    block.host.removeAttribute("style");
    block.drawn = drawer.draw(block.host, viewOf(id, block.title), doorsOf(id));
  }

  /** What stands until it is drawn: its title, in the room of a small output. */
  function placeholder(host: HTMLElement, title: string) {
    const doc = host.ownerDocument;
    host.style.cssText = "box-sizing:border-box;min-height:120px;border:1px solid var(--border);border-radius:12px;padding:10px 12px;font-size:13px;color:var(--muted-foreground)";
    const words = doc.createElement("span");
    words.textContent = title;
    host.replaceChildren(words);
  }

  const trim = () => {
    const away = [...blocks].filter(([, block]) => block.at === null);
    for (const [id, block] of away.slice(0, Math.max(0, away.length - KEPT))) {
      block.drawn?.end();
      blocks.delete(id);
    }
  };

  return {
    /** Where blocks stand in thread `key`, by the id of the call each stands at. The same map while nothing moved. */
    placesIn(key: string | null, rows: readonly Row[]): ReadonlyMap<string, Place> {
      const map = new Map<string, Place>();
      if (remote) {
        const told = guessed(rows);
        for (const row of rows) {
          const block = isShowOutput(row) ? told.get(row.item.id) : undefined;
          if (!block) continue;
          map.set(row.item.id, { attachmentId: PLACE + block.key, title: block.title, height: 0 });
          // A program the engine cut short is not drawn half.
          const state: OutputState = { title: block.title, ui: block.ui ?? "Open it on the PC.", sent: [], hears: false };
          if (JSON.stringify(states.get(block.key)) !== JSON.stringify(state)) {
            states.set(block.key, state);
            blocks.get(block.key)?.drawn?.show(viewOf(block.key, block.title));
          }
        }
      } else {
        const stands = new Set<string>();
        for (const row of rows) {
          if (!isShowOutput(row)) continue;
          const id = made.get(row.sourceItemId ?? row.item.id);
          if (id === undefined) ask(row);
          if (!id || stands.has(id)) continue;
          stands.add(id);
          map.set(row.item.id, { attachmentId: PLACE + id, title: argsOf(row.item.input).title, height: 0 });
        }
      }
      const said = JSON.stringify([...map]);
      const kept = places.get(key ?? "");
      if (kept?.said === said) return kept.map;
      places.set(key ?? "", { said, map });
      return map;
    },
    /** The app answers from now on: what was asked before goes. */
    connected() {
      connected = true;
      flush();
    },
    /** `{ dp: "outputs" }`: what calls made, and the outputs that changed. */
    take(message: { items?: Record<string, string | null>; unread?: string[]; outputs?: Record<string, OutputState> }) {
      let moved = false;
      for (const [item, id] of Object.entries(message.items ?? {})) {
        if (made.get(item) === id) continue;
        made.set(item, id);
        moved = true;
      }
      for (const [id, state] of Object.entries(message.outputs ?? {})) {
        const was = states.get(id);
        states.set(id, state);
        const block = blocks.get(id);
        if (!block) continue;
        // Gone, it is named as it was last.
        if ("gone" in state && was && !("gone" in was)) block.title = was.title;
        if (block.drawn) block.drawn.show(viewOf(id, block.title));
        else drawIn(id, block);
      }
      if (message.unread?.length) {
        const unread = message.unread;
        win.setTimeout(() => {
          for (const item of unread) asked.delete(item);
          changed();
        }, AGAIN_MS);
      }
      if (moved) changed();
    },
    /** `{ dp: "outputImage" }`: the image a block asked for. */
    image(message: { ask?: number; frame?: ArrayBuffer | number[]; refused?: string }) {
      const waits = images.get(message.ask ?? -1);
      if (!waits) return;
      images.delete(message.ask!);
      if (message.frame) waits.ok(message.frame);
      else waits.no({ kind: message.refused ?? "io", message: "" });
    },
    look(next: OutputLook) {
      look = next;
      drawer?.setLook(next);
    },
    /**
     * Puts block `place` in `at`, a row of the page's; the returned function takes it out. The page's list draws only the rows near the
     * screen: a block scrolled away is kept as it was left and comes back the same, at the same height.
     */
    mount(place: string, title: string, at: HTMLElement): () => void {
      const id = place.slice(PLACE.length);
      let block = blocks.get(id);
      if (!block) {
        block = { host: at.ownerDocument.createElement("div"), at: null, title };
        block.host.dataset.dpOutput = id;
        placeholder(block.host, title);
      }
      // The latest last: the first to go when too many are kept.
      blocks.delete(id);
      blocks.set(id, block);
      block.at = at;
      at.append(block.host);
      drawIn(id, block);
      const mine = block;
      return () => {
        if (mine.at !== at) return;
        mine.host.remove();
        mine.at = null;
        trim();
      };
    },
  };
}
