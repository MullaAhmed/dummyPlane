import { createStore } from "zustand";
import { WIRE_VERSION, type AppFrame, type PageFrame, type Right } from "@/host/wire";
import { followerMessages } from "./messages";

/*
 * The page's one connection to the PC, and its coming back after a cut, as the chat engine's client does: after 250 ms, then from
 * 1 s doubling up to 5 minutes, and at once when the page is shown again or the network is back.
 */

const FIRST_MS = 250;
const NEXT_MS = 1_000;
const MOST_MS = 5 * 60_000;
/** A question not answered by then failed: the PC sleeps, or the link is dead and does not know it yet. */
const ANSWER_MS = 30_000;
/** A connection that says nothing for that long after it opened is no dummyPlane. */
const HELLO_MS = 10_000;

export type LinkState =
  /** The first connection, not made yet. */
  | { state: "connecting" }
  | { state: "open"; page: number; version: string; rights: readonly Right[] }
  /** The PC sleeps, dummyPlane is closed, or the network is gone. `tries` since; `next`, when it is tried again. */
  | { state: "away"; since: number; tries: number; next: number | null }
  /** This browser was taken off the PC's list, or was paired for its chats alone. */
  | { state: "removed" | "chatsOnly" }
  /** dummyPlane was updated, and speaks another way: the page must be read again. */
  | { state: "outdated" };

export const linkStore = createStore<LinkState>()(() => ({ state: "connecting" }));

/**
 * Whether this browser may come in, asked once a socket ended: a browser tells a page nothing of why (code 1006). `later`:
 * nothing answered, or the door is there and the cut was only a cut.
 */
export type Standing = "removed" | "chatsOnly" | "later";
export async function standing(): Promise<Standing> {
  const answer = await fetch("/dp/me", { cache: "no-store" }).catch(() => null);
  if (answer?.status === 401) return "removed";
  if (!answer?.ok) return "later";
  const { rights } = (await answer.json().catch(() => ({}))) as { rights?: unknown };
  return Array.isArray(rights) && !rights.includes("app") ? "chatsOnly" : "later";
}

/** Bytes as they travel (base64), as the app's own window gets them. */
function bytesOf(text: string): ArrayBuffer {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes.buffer;
}

/** How long the try number `tries` (from 0) waits. */
export const waitBefore = (tries: number): number => (tries === 0 ? FIRST_MS : Math.min(NEXT_MS * 2 ** (tries - 1), MOST_MS));

export interface Refusal {
  kind: string;
  message: string;
}

/** `unanswered`: it was sent, and whether it was done is not known. */
const refusal = (message: string, kind: "io" | "unanswered" = "io"): Refusal => ({ kind, message });

export interface LinkDeps {
  /** Makes the socket; the page's own by default. */
  open: () => WebSocket;
  standing?: () => Promise<Standing>;
}

export function createLink({ open, standing: ask = standing }: LinkDeps) {
  let socket: WebSocket | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ended = false;
  let tries = 0;
  let since = 0;
  let calls = 0;
  const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (why: Refusal | string) => void; timer: ReturnType<typeof setTimeout> }>();
  const events = new Map<string, Set<(payload: unknown) => void>>();
  const docs = new Set<(body: unknown) => void>();
  const arrivals = new Set<() => void>();
  const cuts = new Set<() => void>();
  const bytes = new Set<(data: ArrayBuffer) => void>();
  const refusals = new Set<(id: string, why: string) => void>();

  const set = (state: LinkState) => linkStore.setState(state, true);
  const isOpen = () => linkStore.getState().state === "open";

  /** What was asked and not answered is not known: whoever asked is told, never left waiting. */
  function dropCalls(why: string) {
    for (const call of waiting.values()) {
      clearTimeout(call.timer);
      call.reject(refusal(why, "unanswered"));
    }
    waiting.clear();
  }

  function heard(message: AppFrame) {
    switch (message.t) {
      case "hello": {
        const { page, version, rights } = message;
        tries = 0;
        since = 0;
        set({ state: "open", page, version, rights });
        for (const listener of arrivals) listener();
        return;
      }
      case "answer": {
        const call = waiting.get(message.id);
        if (!call) return;
        waiting.delete(message.id);
        clearTimeout(call.timer);
        if (message.ok) call.resolve("bytes" in message ? bytesOf(message.bytes) : message.value);
        // A command that fails with words alone gives them alone, as to the window.
        else call.reject(message.error.kind === "text" ? message.error.message : message.error);
        return;
      }
      case "event":
        for (const listener of events.get(message.name) ?? []) listener(message.payload);
        return;
      case "doc":
        for (const listener of docs) listener(message.body);
        return;
      case "acted":
        for (const listener of refusals) listener(message.id, message.error.kind === "arguments" ? followerMessages.act.unread : message.error.message);
        return;
    }
  }

  function lost(why: Standing) {
    socket = null;
    dropCalls("the connection to the PC was cut");
    if (ended) return;
    if (why !== "later") return set({ state: why });
    since ||= Date.now();
    const wait = waitBefore(tries++);
    set({ state: "away", since, tries, next: Date.now() + wait });
    clearTimeout(timer);
    timer = setTimeout(connect, wait);
  }

  function connect() {
    clearTimeout(timer);
    timer = undefined;
    if (ended || socket) return;
    const now = linkStore.getState();
    if (now.state === "away") set({ ...now, next: null });
    let mine: WebSocket;
    try {
      mine = open();
    } catch (error) {
      console.warn("no connection to the PC", error);
      return lost("later");
    }
    mine.binaryType = "arraybuffer";
    socket = mine;
    const late = setTimeout(() => mine.close(), HELLO_MS);
    let over = false;
    const end = () => {
      clearTimeout(late);
      if (over || socket !== mine) return;
      over = true;
      // Said at once: what is on screen is from now on what it was, whatever the reason.
      if (isOpen()) for (const listener of cuts) listener();
      if (isOpen()) set({ state: "away", since: (since = Date.now()), tries, next: null });
      ask().then(
        (why) => socket === mine && lost(why),
        () => socket === mine && lost("later"),
      );
    };
    mine.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (socket !== mine || over) return;
      if (data instanceof ArrayBuffer) return bytes.forEach((listener) => listener(data));
      if (typeof data !== "string") return;
      let message: AppFrame;
      try {
        message = JSON.parse(data) as AppFrame;
      } catch {
        return console.warn("the PC said what is no message");
      }
      if (message.t === "hello") {
        clearTimeout(late);
        if (message.wire !== WIRE_VERSION) {
          over = true;
          ended = true;
          mine.close();
          return set({ state: "outdated" });
        }
      }
      heard(message);
    };
    mine.onclose = end;
  }

  /** Someone looks again, or the network is back: no wait goes on for them. */
  const now = () => {
    if (linkStore.getState().state !== "away" || socket) return;
    tries = 0;
    connect();
  };

  const send = (message: PageFrame) => {
    if (!isOpen() || !socket || socket.readyState !== 1) return false;
    socket.send(JSON.stringify(message));
    return true;
  };

  return {
    start() {
      connect();
      const shown = () => document.visibilityState === "visible" && now();
      document.addEventListener("visibilitychange", shown);
      window.addEventListener("online", now);
      return () => {
        ended = true;
        clearTimeout(timer);
        document.removeEventListener("visibilitychange", shown);
        window.removeEventListener("online", now);
        dropCalls("the page is closed");
        socket?.close();
        socket = null;
      };
    },
    now,
    /** Asks the PC to run a command it allows. Rejects as Rust does, with a kind and its words. */
    call(command: string, args: Record<string, unknown> = {}, within = ANSWER_MS): Promise<unknown> {
      const id = ++calls;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiting.delete(id);
          reject(refusal("the PC did not answer in time", "unanswered"));
        }, within);
        waiting.set(id, { resolve, reject, timer });
        if (send({ t: "call", id, command, args })) return;
        waiting.delete(id);
        clearTimeout(timer);
        reject(refusal("the PC cannot be reached"));
      });
    },
    /** Asks the window to do something (`./acts`). False when nothing was sent. */
    act: (id: string, act: string, args: object) => send({ t: "act", id, act, args }),
    /** Sends a change made here (`./edits`). False when nothing was sent. */
    edit: (id: string, edit: string, args: object) => send({ t: "edit", id, edit, args }),
    /** Hears of an act or a change that Rust refused. */
    onRefusal(listener: (id: string, why: string) => void) {
      refusals.add(listener);
      return () => void refusals.delete(listener);
    },
    /** Hears each time the connection goes: what was asked and not answered is not known. */
    onCut(listener: () => void) {
      cuts.add(listener);
      return () => void cuts.delete(listener);
    },
    /** Shows terminal `nodeId` under the number `stream`, in binary frames from here on (`./terminal/stream`). False when nothing was sent. */
    watch: (stream: number, nodeId: string) => send({ t: "watch", stream, nodeId }),
    unwatch: (stream: number) => send({ t: "unwatch", stream }),
    /** Sends a binary frame, now or never: false when it went nowhere. */
    bytes(frame: Uint8Array<ArrayBuffer>) {
      if (!isOpen() || !socket || socket.readyState !== 1) return false;
      socket.send(frame);
      return true;
    },
    onBytes(listener: (data: ArrayBuffer) => void) {
      bytes.add(listener);
      return () => void bytes.delete(listener);
    },
    /** Asks the window for documents. False when nothing could be sent: `onArrival` is the time to ask again. */
    ask: (body: unknown) => send({ t: "doc", body }),
    onDoc(listener: (body: unknown) => void) {
      docs.add(listener);
      return () => void docs.delete(listener);
    },
    onEvent(name: string, listener: (payload: unknown) => void) {
      const all = events.get(name) ?? new Set();
      all.add(listener);
      events.set(name, all);
      return () => void all.delete(listener);
    },
    /** Hears each time the PC knows this page: the first, and after each cut. At once when it does already. */
    onArrival(listener: () => void) {
      arrivals.add(listener);
      if (isOpen()) listener();
      return () => void arrivals.delete(listener);
    },
  };
}

export type Link = ReturnType<typeof createLink>;
