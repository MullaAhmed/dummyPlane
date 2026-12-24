// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { chatStore } from "@/engine/chatStore";
import { emptyChat } from "@/engine/reducer";
import type { ChoicesState } from "@/engine/together/rechoose";
import { ChatChoicesLine } from "./ChatChoicesLine";
import { restartNow } from "./launchRestart";

vi.mock("@excalidraw/excalidraw", () => ({}));
const told = vi.hoisted(() => ({ state: undefined as string | undefined, pending: false }));
vi.mock("@/engine/together/rechoose", () => ({ useChoicesState: () => told.state }));
vi.mock("./launchRestart", () => ({ restartNow: vi.fn() }));
vi.mock("./startedChoice", () => ({ useRestartPending: () => told.pending }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
const draw = async (state: ChoicesState | undefined, pending: boolean) => {
  Object.assign(told, { state, pending });
  await act(async () => root.render(<ChatChoicesLine key={`${state}`} nodeId="ada" choice={undefined} />));
  return { line: host.querySelector("p")!.textContent, button: host.querySelector("button") };
};
const run = (status: string) => chatStore.setState({ chats: { ada: { ...emptyChat, launched: true, runs: { r1: { id: "r1", status, ordinal: 1, begun: true } } } as never } });

beforeEach(() => {
  chatStore.setState({ chats: { ada: { ...emptyChat, launched: true } }, links: { ada: { state: "ready" } } });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("offers nothing while nothing changed, and says the conversation stays", async () => {
  const { line, button } = await draw(undefined, false);
  expect(line).toContain("The conversation goes on");
  expect(button).toBeNull();
});

it("takes a pending change at the press, says it is on its way, then that it is done", async () => {
  const { button } = await draw(undefined, true);
  expect(button!.textContent).toBe("Restart now");
  await act(async () => button!.click());
  expect(restartNow).toHaveBeenCalledWith("ada");
  const during = await draw("applying", true);
  expect(during.button!.disabled).toBe(true);
  expect(during.button!.textContent).toBe("Restarting…");
  const after = await draw("done", false);
  expect(after.line).toBe("Applied. The conversation goes on.");
  expect(after.button).toBeNull();
});

it("says what a change waits for: the agent's work, or the connection", async () => {
  run("running");
  const atWork = await draw("waiting", true);
  expect(atWork.line).toContain("when it finishes");
  expect(atWork.button!.disabled).toBe(true);
  await act(async () => chatStore.setState({ links: { ada: { state: "reconnecting" } } }));
  expect((await draw("waiting", true)).line).toContain("once the chat is connected");
});

it("offers it again after a failure", async () => {
  const { line, button } = await draw("failed", true);
  expect(line).toBe("Could not apply the new choices");
  expect(button!.textContent).toBe("Try again");
});
