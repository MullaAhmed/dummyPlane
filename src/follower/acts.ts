/**
 * What this browser asks the PC to do (`./actWire`), and how each goes. An act not answered when the connection was cut is
 * asked about once it is back, never sent again by itself: the window says what became of it, or that it never had it.
 */
import { createStore, useStore } from "zustand";
import { isActed, settled, type ActArgs, type ActName, type ActState } from "./actWire";
import type { Link } from "./link";
import { followerMessages } from "./messages";

/** An act of this page's, with the node it is about: its card shows how it goes. */
export interface Act {
  id: string;
  act: ActName;
  nodeId: string | null;
  /** `away`: the connection was cut under it. */
  now: ActState | { state: "sent" } | { state: "away" };
}

/** What stands in a node's place for an act on a setting: how each goes is said on its own row. */
export const settingPlace = (key: string) => `setting:${key}`;

export const actsStore = createStore<{ acts: readonly Act[] }>()(() => ({ acts: [] }));

type Done = Extract<ActState, { state: "done" }>;

const isOver = ({ now }: Act) => now.state !== "sent" && now.state !== "away" && settled(now);

/** What is said of an act that was not done; null while it goes on, or once it is done. */
export function notDone({ now }: Act): string | null {
  if (now.state === "refused") return now.why;
  return now.state === "lost" ? followerMessages.act.lost : null;
}

export function createActor(link: Pick<Link, "act" | "onDoc" | "onArrival" | "onRefusal" | "onCut">) {
  const ends = new Map<string, (end: Done | null) => void>();
  /** The run of the window each was sent to; null when none had been heard from. */
  const runs = new Map<string, string | null>();
  let run: string | null = null;

  const turn = (id: string, now: Act["now"]) => {
    actsStore.setState(({ acts }) => ({ acts: acts.map((one) => (one.id === id ? { ...one, now } : one)) }));
    if (now.state !== "done" && now.state !== "refused" && now.state !== "lost") return;
    runs.delete(id);
    ends.get(id)?.(now.state === "done" ? now : null);
    ends.delete(id);
  };
  const waiting = () => actsStore.getState().acts.filter((one) => !isOver(one));

  return {
    /** Asks for an act. Answers once it is done; null when it was not, its why then in the store. */
    do<Name extends ActName>(act: Name, args: ActArgs[Name]): Promise<Done | null> {
      const id = crypto.randomUUID();
      const nodeId = "nodeId" in args ? args.nodeId : "key" in args ? settingPlace(args.key) : null;
      // A new act on a node takes the place of what was said of the last ones there.
      actsStore.setState(({ acts }) => ({ acts: [...acts.filter((one) => one.nodeId !== nodeId || !isOver(one)), { id, act, nodeId, now: { state: "sent" } }] }));
      return new Promise((resolve) => {
        ends.set(id, resolve);
        runs.set(id, run);
        if (!link.act(id, act, args)) turn(id, { state: "refused", why: followerMessages.act.away });
      });
    },
    /** Lets go of what was said of node `nodeId`'s last act. */
    forget: (nodeId: string | null) => actsStore.setState(({ acts }) => ({ acts: acts.filter((one) => one.nodeId !== nodeId || !isOver(one)) })),
    start() {
      const off = [
        link.onDoc((body) => {
          // Every document says which run of the window it is from.
          if (typeof (body as { epoch?: unknown }).epoch === "string") run = (body as { epoch: string }).epoch;
          if (!isActed(body)) return;
          const { acted, run: of, ...now } = body;
          const sentTo = runs.get(acted);
          run = of;
          if (!runs.has(acted)) return;
          // dummyPlane started again since: it may have been done before.
          if (now.state === "lost" && sentTo !== of) return turn(acted, { state: "refused", why: followerMessages.act.unknown });
          turn(acted, now);
        }),
        // Rust's own: this browser may not, or what was asked is no act.
        link.onRefusal((id, why) => turn(id, { state: "refused", why })),
        link.onCut(() => waiting().forEach(({ id }) => turn(id, { state: "away" }))),
        link.onArrival(() => {
          const ids = waiting().map(({ id }) => id);
          if (ids.length > 0) link.act(crypto.randomUUID(), "became", { ids });
        }),
      ];
      return () => {
        for (const end of off) end();
        for (const end of ends.values()) end(null);
        ends.clear();
        actsStore.setState({ acts: [] });
      };
    },
  };
}
export type Actor = ReturnType<typeof createActor>;

let mine: Actor | null = null;
/** The page's own, given by its start (`./boot`). */
export const actWith = (actor: Actor | null) => void (mine = actor);
/** Asks the PC for an act; false when it was not done. */
export const act = <Name extends ActName>(name: Name, args: ActArgs[Name]): Promise<boolean> => (mine?.do(name, args) ?? Promise.resolve(null)).then((end) => end !== null);
/** Asks for an agent on a canvas; its node, or null when it was not started. */
export const launch = (args: ActArgs["launch"]): Promise<string | null> => (mine?.do("launch", args) ?? Promise.resolve(null)).then((end) => end?.made ?? null);
export const forgetActOn = (nodeId: string | null) => mine?.forget(nodeId);

/** The last act on node `nodeId`, for its card; null, the last that was on none: a launch. */
export const useActOn = (nodeId: string | null): Act | undefined => useStore(actsStore, ({ acts }) => acts.findLast((one) => one.nodeId === nodeId));
