// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ANSWER_HOLD_MS } from "@/lib/answerHold";
import { clickAt, wait } from "@/lib/answerHold.testkit";
import type { NodeRecord } from "@/store/nodes";
import type { PanelWish } from "./framedBrowserStore";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));
const told = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("./bridge", () => ({ tellClient: (message: Record<string, unknown>) => void told.push(message) }));
const answered = vi.hoisted(() => [] as unknown[][]);
vi.mock("@/engine/chatAnswers", async (original) => ({ ...(await original<object>()), answerApproval: (...args: unknown[]) => (answered.push(args), Promise.resolve(true)) }));
const waiting = vi.hoisted(() => ({ approvals: [] as object[] }));
vi.mock("@/engine/chatView", async (original) => ({ ...(await original<object>()), waitingOn: () => ({ approvals: waiting.approvals, questions: [] }) }));

const { FramedGuard, seenWhole } = await import("./FramedGuard");
const { framedGuardStore } = await import("./framedBrowserStore");
const { nodesStore } = await import("@/store/nodes");
const { chatStore } = await import("@/engine/chatStore");
const { emptyChat } = await import("@/engine/reducer");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const READ = ANSWER_HOLD_MS + 60;
const HEIGHT = 200;
const wish = (more: Partial<PanelWish> = {}): PanelWish => ({ threadId: "t", rect: { x: 100, y: 40, width: 600, height: 500 }, visible: true, covered: false, ...more });
const ask = (requestId: string, guarded = true) => ({ requestId, threadId: "t", requestKind: "command", supportsFeedback: false, prompt: `rm -rf ${requestId}`, reason: "It asks", ...(guarded ? { guarded: true } : {}) });

let root: Root;
let host: HTMLDivElement;
const place = (next: PanelWish | null) => act(async () => framedGuardStore.setState({ wish: next }));
/** The engine's next word on the chat: what waits is read again. */
const asks = (...all: object[]) =>
  act(async () => {
    waiting.approvals = all;
    chatStore.setState((s) => ({ chats: { ...s.chats, a: { ...emptyChat } } }));
  });
const button = (text: string) => [...host.querySelectorAll("button")].find((each) => each.textContent?.trim() === text)!;
const card = () => host.querySelector<HTMLElement>("[data-framed-guard] > div");
const shows = () => card() !== null && !card()!.inert && !card()!.classList.contains("invisible");

beforeEach(async () => {
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(HEIGHT);
  told.length = 0;
  answered.length = 0;
  const node = { workspaceId: "w", kind: "terminal", payload: { title: "", name: "Ada", agent: "claude", cwd: "C:/api", shell: "default", command: "", engine: { threadId: "t", model: "m", launched: true } } } as unknown as NodeRecord;
  nodesStore.setState({ nodes: { a: node } });
  await asks(ask("r1"));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<FramedGuard />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  framedGuardStore.setState({ wish: null });
  vi.restoreAllMocks();
});

it("answers from the app itself, with the app's own words, name and request", async () => {
  expect(card()).toBeNull();
  await place(wish());
  expect(shows()).toBe(true);
  expect(host.textContent).toContain("from Ada");
  expect(host.textContent).toContain("rm -rf r1");
  expect(told.at(-1)).toEqual({ dp: "guardCard", threadId: "t", height: HEIGHT, shown: true });
  // No answer that lasts, and nothing takes the keyboard.
  expect([...host.querySelectorAll("button")].map((each) => each.textContent?.trim())).toEqual(["Allow", "Deny"]);
  expect(document.activeElement).toBe(document.body);
  await wait(READ);
  await clickAt(button("Allow"));
  expect(answered).toEqual([["a", "r1", "accept"]]);
});

it("takes no press within the hold: when it comes, at the next question, at a new place, and back in sight", async () => {
  await place(wish());
  const refused = async () => {
    await clickAt(button("Allow"));
    await clickAt(button("Deny"));
    expect(answered).toEqual([]);
  };
  await refused();
  await wait(READ);
  await asks(ask("r2"));
  await refused();
  await wait(READ);
  await place(wish({ rect: { x: 100, y: 10, width: 600, height: 500 } }));
  await refused();
  await wait(READ);
  await place(wish({ covered: true }));
  await place(wish());
  await refused();
  await wait(READ);
  await clickAt(button("Deny"));
  expect(answered).toEqual([["a", "r2", "decline"]]);
});

it("goes with its room, under what covers it, without room for all of it, and for a chat that asks nothing of the kind", async () => {
  await place(wish());
  for (const [why, gone] of Object.entries({
    hidden: wish({ visible: false }),
    covered: wish({ covered: true }),
    low: wish({ rect: { x: 100, y: 40, width: 600, height: HEIGHT - 1 } }),
    narrow: wish({ rect: { x: 100, y: 40, width: 200, height: 500 } }),
    another: wish({ threadId: "t2" }),
    none: null,
  })) {
    await place(gone);
    expect(shows(), why).toBe(false);
    expect(told.at(-1), why).toMatchObject({ dp: "guardCard", shown: false });
    await place(wish());
    expect(shows(), why).toBe(true);
  }
  await asks(ask("r1", false));
  expect(card()).toBeNull();
});

it("stays while a menu of the page's lies over its room above it, not over the card", () => {
  const over = (y: number, height: number) => wish({ covered: true, over: [{ x: 100, y, width: 100, height }] });
  // It stands at the foot: from 340 to 540.
  expect(seenWhole(over(40, 300), HEIGHT)).toBe(true);
  expect(seenWhole(over(40, 301), HEIGHT)).toBe(false);
});
