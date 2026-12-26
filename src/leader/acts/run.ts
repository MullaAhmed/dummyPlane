/**
 * The window's side of what a browser asks it to do (`@/follower/actWire`): each act is run once, whatever the page sends
 * again, and its page is told how it goes. What an act does is in the files beside this one; which there are, in `./all`.
 */
import { startShownStore, type FromBrowser } from "@/agents/startQuestion";
import { settled, type Acted, type ActState, type Asked } from "@/follower/actWire";
import { errorDetail } from "@/lib/errorToast";
import { actMessages } from "./messages";

/** A paired browser, as Rust names it: never by the page's own word. */
export interface Browser {
  id: string;
  name: string;
}

/** What an act knows of who asks. */
export interface Asking {
  browser: Browser;
  /** The act's own id: a message goes under it, so that the engine takes it once too. */
  id: string;
  /** Says which project it is about: a question open for it on the PC is then told to the browser. */
  about: (projectId: string | null) => void;
  /** Given to whatever may wait before it is done. A page that left says nothing of its browser: a closed tab's act goes
   * on, one of a browser removed since does not. */
  from: FromBrowser;
}

/** An act that is not done, with the words the browser shows. */
export class Refused extends Error {}

/** Does an act, and says the node it made, if any; rejects with `Refused` when it is not to be done. */
export type Run = (asked: Exclude<Asked, { act: "became" }>, asking: Asking) => Promise<string | void>;

/** The acts of a browser remembered, so that one sent again is not done again. */
const KEPT = 500;

interface Kept {
  now: ActState;
  /** The pages told how it goes: a page back from a cut is another. */
  pages: Set<number>;
}

export interface ActsDeps {
  say: (page: number, acted: Acted) => void;
  run: Run;
  /** This run of the window. */
  epoch: string;
  /** Whether a browser is still on the list, with the whole app. */
  isPaired: (browserId: string) => Promise<boolean>;
  /** An act was not done, as its browser was removed while it waited: no page is there to hear it. */
  dropped: (browser: Browser, asked: Asked["act"]) => void;
}

export function createActs({ say, run, epoch, isPaired, dropped }: ActsDeps) {
  /** By browser, then id: one browser neither learns nor stops what another asked, nor has it forgotten. */
  const kept = new Map<string, Map<string, Kept>>();
  const of = (browser: Browser) => kept.get(browser.id) ?? kept.set(browser.id, new Map()).get(browser.id)!;

  const tell = (page: number, id: string, now: ActState) => say(page, { acted: id, run: epoch, ...now });

  function put(browser: Browser, id: string, one: Kept) {
    const mine = of(browser).set(id, one);
    for (const [old, { now }] of mine) {
      if (mine.size <= KEPT) break;
      if (settled(now)) mine.delete(old);
    }
  }

  async function begin(page: number, browser: Browser, id: string, asked: Exclude<Asked, { act: "became" }>) {
    const one: Kept = { now: { state: "running" }, pages: new Set([page]) };
    put(browser, id, one);
    const turn = (now: ActState) => {
      one.now = now;
      for (const each of one.pages) tell(each, id, now);
    };
    turn({ state: "running" });
    let project: string | null = null;
    const look = () => {
      const waits = project !== null && startShownStore.getState().shown?.projectId === project;
      if (waits !== (one.now.state === "waiting")) turn({ state: waits ? "waiting" : "running" });
    };
    const unhear = startShownStore.subscribe(look);
    const about = (projectId: string | null) => {
      project = projectId;
      look();
    };
    let removed = false;
    const from: FromBrowser = {
      name: browser.name,
      stays: async () => {
        removed = !(await isPaired(browser.id));
        return !removed;
      },
    };
    try {
      const made = await run(asked, { browser, id, about, from });
      unhear();
      turn({ state: "done", ...(made ? { made } : {}) });
    } catch (error) {
      unhear();
      if (removed) dropped(browser, asked.act);
      if (!(error instanceof Refused)) console.warn(`${asked.act}, asked from ${browser.name}, failed`, error);
      turn({ state: "refused", why: error instanceof Refused ? error.message : errorDetail(error) || actMessages.failed });
    }
  }

  return {
    async heard(page: number, browser: Browser, id: string, asked: Asked): Promise<void> {
      if (asked.act === "became") {
        for (const one of asked.args.ids) {
          const known = of(browser).get(one);
          // Said not to have been done: it must not be done later, by a frame still on its way.
          if (!known) put(browser, one, { now: { state: "lost" }, pages: new Set() });
          else known.pages.add(page);
          tell(page, one, known?.now ?? { state: "lost" });
        }
        return;
      }
      const known = of(browser).get(id);
      if (!known) return begin(page, browser, id, asked);
      known.pages.add(page);
      tell(page, id, known.now);
    },
    left(page: number) {
      for (const mine of kept.values()) for (const { pages } of mine.values()) pages.delete(page);
    },
  };
}

export type Acts = ReturnType<typeof createActs>;
