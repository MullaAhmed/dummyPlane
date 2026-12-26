/** An act from a browser: done once whatever is sent again, and told to its page through a cut, or that it never will be. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { startShownStore } from "@/agents/startQuestion";
import type { Acted, Asked } from "@/follower/actWire";
import { actsStore, createActor, notDone } from "@/follower/acts";
import { createActs, Refused, type Browser, type Run } from "./run";

const LAPTOP: Browser = { id: "d1", name: "Chrome on Windows" };
const TABLET: Browser = { id: "d2", name: "Safari on iPad" };
const MESSAGE = { act: "message", args: { nodeId: "n", text: "Hello" } } as const satisfies Asked;

/** The acts under way, ended by hand. */
let under: { asked: Asked; about: (projectId: string | null) => void; done: () => void; fail: (why: Error) => void }[];
const run: Run = (asked, { about }) => new Promise((done, fail) => under.push({ asked, about, done, fail }));
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function windowOf(epoch = "run-1") {
  const pages = new Map<number, (acted: Acted) => void>();
  const said: [number, Acted][] = [];
  const acts = createActs({
    epoch,
    run,
    isPaired: () => Promise.resolve(true),
    dropped: () => undefined,
    say: (page, acted) => {
      said.push([page, acted]);
      pages.get(page)?.(acted);
    },
  });
  return { acts, pages, said, states: (id: string) => said.filter(([, one]) => one.acted === id).map(([page, one]) => [page, one.state]) };
}

beforeEach(() => {
  under = [];
  startShownStore.setState({ shown: null });
  actsStore.setState({ acts: [] });
});

describe("the window", () => {
  it("does an act sent twice once, and tells how it stands", async () => {
    const { acts, states } = windowOf();
    void acts.heard(1, LAPTOP, "a", MESSAGE);
    void acts.heard(1, LAPTOP, "a", MESSAGE);
    expect(under).toHaveLength(1);
    under[0].done();
    await settle();
    void acts.heard(1, LAPTOP, "a", MESSAGE);
    expect(under).toHaveLength(1);
    expect(states("a")).toEqual([[1, "running"], [1, "running"], [1, "done"], [1, "done"]]);
  });

  it("takes one id from two browsers for two acts, and tells neither of the other's", async () => {
    const { acts, states } = windowOf();
    void acts.heard(1, LAPTOP, "a", MESSAGE);
    void acts.heard(2, TABLET, "a", MESSAGE);
    expect(under).toHaveLength(2);
    under[0].done();
    await settle();
    expect(states("a")).toEqual([[1, "running"], [2, "running"], [1, "done"]]);
  });

  it("says why an act was not done, in the words given or the error's own", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { acts, said } = windowOf();
    void acts.heard(1, LAPTOP, "a", MESSAGE);
    void acts.heard(1, LAPTOP, "b", MESSAGE);
    under[0].fail(new Refused("It was closed"));
    under[1].fail(new Error("The disk is full"));
    await settle();
    expect(said.slice(2).map(([, one]) => one)).toEqual([
      { acted: "a", run: "run-1", state: "refused", why: "It was closed" },
      { acted: "b", run: "run-1", state: "refused", why: "The disk is full" },
    ]);
  });

  it("says that an act waits for a question of its project open on the PC, and no other's", async () => {
    const { acts, states } = windowOf();
    void acts.heard(1, LAPTOP, "a", MESSAGE);
    under[0].about("p");
    startShownStore.setState({ shown: { projectId: "other", program: "claude" } });
    startShownStore.setState({ shown: { projectId: "p", program: "claude" } });
    startShownStore.setState({ shown: null });
    under[0].done();
    await settle();
    startShownStore.setState({ shown: { projectId: "p", program: "claude" } });
    expect(states("a")).toEqual([[1, "running"], [1, "waiting"], [1, "running"], [1, "done"]]);
  });

  it("never does what it said it never had, when that comes after all", async () => {
    const { acts, states } = windowOf();
    void acts.heard(2, LAPTOP, "q", { act: "became", args: { ids: ["late"] } });
    void acts.heard(1, LAPTOP, "late", MESSAGE);
    expect(under).toHaveLength(0);
    expect(states("late")).toEqual([[2, "lost"], [1, "lost"]]);
  });
});

/** A page whose connection is cut by hand; each connection is another page to the window. */
function pageTo(first: ReturnType<typeof windowOf>, browser = LAPTOP) {
  let to = first;
  let page = 1;
  let open = true;
  /** What was sent and has not arrived yet. */
  let slow = false;
  let doc: (body: unknown) => void = () => undefined;
  let arrive: () => void = () => undefined;
  let cut: () => void = () => undefined;
  const lost: Asked[] = [];
  const listen = () => to.pages.set(page, (acted) => open && doc(acted));
  const actor = createActor({
    act: (id, act, args) => {
      if (!open) return false;
      const asked = { act, args } as Asked;
      if (slow) lost.push(asked);
      else void to.acts.heard(page, browser, id, asked);
      return true;
    },
    onDoc: (heard) => ((doc = heard), () => undefined),
    onArrival: (heard) => ((arrive = heard), () => undefined),
    onCut: (heard) => ((cut = heard), () => undefined),
    onRefusal: () => () => undefined,
  });
  actor.start();
  listen();
  doc({ topic: "places", epoch: "run-1" });
  return {
    actor,
    lose: () => (slow = true),
    cut() {
      open = false;
      to.acts.left(page);
      cut();
    },
    back(now = to) {
      to = now;
      page++;
      open = true;
      slow = false;
      listen();
      arrive();
    },
    now: () => actsStore.getState().acts.map((one) => one.now.state),
    why: () => notDone(actsStore.getState().acts[0]),
  };
}

describe("a page whose connection is cut under an act", () => {
  it("is told how it ended once it is back, and nothing is done twice", async () => {
    const page = pageTo(windowOf());
    const done = page.actor.do("message", MESSAGE.args);
    page.cut();
    expect(page.now()).toEqual(["away"]);
    under[0].done();
    await settle();
    page.back();
    await expect(done).resolves.toEqual({ state: "done" });
    expect(under).toHaveLength(1);
  });

  it("goes on hearing of one still under way", async () => {
    const page = pageTo(windowOf());
    const done = page.actor.do("message", MESSAGE.args);
    page.cut();
    page.back();
    expect(page.now()).toEqual(["running"]);
    under[0].done();
    await expect(done).resolves.toEqual({ state: "done" });
  });

  it("is told that nothing was done of one that did not arrive", async () => {
    const page = pageTo(windowOf());
    page.lose();
    const done = page.actor.do("message", MESSAGE.args);
    page.cut();
    page.back();
    await expect(done).resolves.toBeNull();
    expect(page.why()).toContain("nothing was done");
  });

  it("is told to look, when dummyPlane started again since", async () => {
    const page = pageTo(windowOf());
    const done = page.actor.do("message", MESSAGE.args);
    page.cut();
    page.back(windowOf("run-2"));
    await expect(done).resolves.toBeNull();
    expect(page.why()).toContain("Look whether it was done");
  });

  it("asks for nothing while the PC is away", async () => {
    const page = pageTo(windowOf());
    page.cut();
    await expect(page.actor.do("message", MESSAGE.args)).resolves.toBeNull();
    page.back();
    expect(under).toHaveLength(0);
  });
});

it("remembers what one browser asked, however much another asks", async () => {
  const said: Acted[] = [];
  const acts = createActs({ epoch: "run-1", run: async () => undefined, isPaired: () => Promise.resolve(true), dropped: () => undefined, say: (_, acted) => said.push(acted) });
  await acts.heard(1, LAPTOP, "first", MESSAGE);
  for (let i = 0; i < 600; i++) await acts.heard(2, TABLET, `t${i}`, MESSAGE);
  await acts.heard(1, LAPTOP, "again", { act: "became", args: { ids: ["first"] } });
  expect(said.at(-1)).toMatchObject({ acted: "first", state: "done" });
});
