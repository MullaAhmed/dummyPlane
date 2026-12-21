// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { ChatView } from "@/chat/ChatView";
import { actionsOf } from "@/chat/testShape";
import { useChatShown } from "@/chat/useChatShown";
import { TooltipProvider } from "@/components/ui/tooltip";
import { chatStore } from "@/engine/chatStore";
import { openSettings } from "@/settings/settingsStore";
import { nodesStore, terminalOf, updateSession, useNodes } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { TerminalNode } from "../terminal/TerminalNode";
import type { TerminalPayload } from "../types";
import { waitingAsked } from "./waitingAsked";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/engine/chatSession", () => ({ openChat: vi.fn(() => vi.fn()), retryChat: vi.fn(), sendDraft: vi.fn(), stopChat: vi.fn(), sendAgain: vi.fn(), discardUnsent: vi.fn(), answerChat: vi.fn(), command: vi.fn(), ready: vi.fn(), instanceOf: vi.fn() }));
vi.mock("../terminal/useTerminalHost", () => ({ useTerminalHost: () => undefined }));
vi.mock("@/settings/settingsStore", async (real) => ({ ...(await real<object>()), openSettings: vi.fn(() => Promise.resolve()) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NAMES = 'hook "PreToolUse (Bash)" (may refuse a call), skill "review"';
const BASE: TerminalPayload = { title: "Claude", name: "Quill", agent: "claude", cwd: "C:/example-project", shell: "default", command: "" };
const CHAT: Partial<TerminalPayload> = { engine: { threadId: "t1", model: "claude-sonnet-5-5", launched: true } };

let root: Root;
const line = () => document.querySelector<HTMLElement>("[data-without]");

function InChatView() {
  const payload = useNodes((s) => terminalOf(s.nodes.n1))!;
  const shown = useChatShown("n1", payload.name, payload);
  return <ChatView agent="claude" state={{ dot: "done", label: "Ready" }} folder={payload.cwd} shown={shown} actions={actionsOf()} details={{ steps: [] }} onShowOnCanvas={vi.fn()} />;
}

/** The three places an agent is shown: its terminal, its chat's card, its chat in the chat view. */
const PLACES: [string, Partial<TerminalPayload>, () => React.ReactElement][] = [
  ["a terminal's card", {}, () => <TerminalNode nodeId="n1" />],
  ["a chat's card", CHAT, () => <TerminalNode nodeId="n1" />],
  ["the chat view", CHAT, () => <InChatView />],
];

async function draw(extra: Partial<TerminalPayload>, place: () => React.ReactElement) {
  await nodesStore.getState().create("n1", { workspaceId: "w1", kind: "terminal", payload: { ...BASE, ...extra } });
  terminalStatusStore.getState().set("n1", { state: "running" });
  chatStore.getState().setLink("n1", { state: "ready" });
  await act(async () => root.render(<TooltipProvider>{place()}</TooltipProvider>));
}

beforeEach(() => {
  mockIPC(() => undefined);
  vi.mocked(openSettings).mockClear();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  nodesStore.setState({ nodes: {} });
  clearMocks();
});

describe.each(PLACES)("what an agent went without, in %s", (_name, kind, place) => {
  it("shows nothing with everything loaded", async () => {
    await draw(kind, place);
    expect(line()).toBeNull();
  });

  it("says quietly what it works without, and that it is not approved", async () => {
    await draw({ ...kind, wentWithout: 'skill "review"' }, place);
    expect(line()!.dataset.without).toBe("waits");
    expect(line()!.textContent).toContain('Works without what you have not approved: skill "review"');
    expect(line()!.querySelector(".text-dp-wait")).toBeNull();
  });

  it("warns when one of them may refuse a call: that check is off", async () => {
    await draw({ ...kind, wentWithout: NAMES, withoutRefuses: true }, place);
    expect(line()!.dataset.without).toBe("refuses");
    expect(line()!.textContent).toContain("A check of this project is off for this agent");
    expect(line()!.textContent).toContain(NAMES);
    expect(line()!.querySelector(".text-dp-wait")).not.toBeNull();
  });

  it("blames the app, not the person, when the app could not read its approvals, and still warns of a check", async () => {
    await draw({ ...kind, wentWithout: NAMES, withoutFault: true }, place);
    expect(line()!.dataset.without).toBe("fault");
    expect(line()!.textContent).toContain("dummyPlane could not read what you approved");
    expect(line()!.textContent).not.toMatch(/you have not approved|your approval/);
    await act(async () => updateSession("n1", { withoutRefuses: true }));
    expect(line()!.dataset.without).toBe("refuses");
    expect(line()!.textContent).toContain("dummyPlane could not read what you approved");
    expect(line()!.textContent).not.toMatch(/you have not approved|your approval/);
  });

  it("says when skills were not looked for, with or without something left out", async () => {
    await draw({ ...kind, skillsUnsearched: true }, place);
    expect(line()!.dataset.without).toBe("unsearched");
    expect(line()!.textContent).toContain("Skills in subfolders were not looked for: git did not answer, so this agent may use one you have not approved");
    await act(async () => updateSession("n1", { wentWithout: NAMES, withoutRefuses: true }));
    expect(line()!.dataset.without).toBe("refuses");
    expect(line()!.textContent).toContain("Skills in subfolders were not looked for, as git did not answer");
    await act(async () => updateSession("n1", { wentWithout: undefined, withoutRefuses: undefined, skillsUnsearched: undefined }));
    expect(line()).toBeNull();
  });

  it("opens the Library at what waits, and goes once the agent has everything", async () => {
    await draw({ ...kind, wentWithout: 'skill "review"' }, place);
    await act(async () => line()!.querySelector<HTMLElement>("[data-see-waiting]")!.click());
    expect(openSettings).toHaveBeenCalledExactlyOnceWith("library");
    expect(waitingAsked.getState()).toEqual({ folder: "C:/example-project" });
    await act(async () => updateSession("n1", { wentWithout: undefined }));
    expect(line()).toBeNull();
  });
});

it("says nothing of a terminal that does not run: its next start may have everything", async () => {
  await draw({ wentWithout: 'skill "review"' }, () => <TerminalNode nodeId="n1" />);
  expect(line()).not.toBeNull();
  await act(async () => terminalStatusStore.getState().set("n1", { state: "exited", code: 0 }));
  expect(line()).toBeNull();
});

it("keeps a key pressed on its button from the canvas, which would delete the node", async () => {
  await draw({ wentWithout: 'skill "review"' }, () => <TerminalNode nodeId="n1" />);
  const heard = vi.fn();
  document.body.addEventListener("keydown", heard);
  line()!.querySelector("[data-see-waiting]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true }));
  document.body.removeEventListener("keydown", heard);
  expect(heard).not.toHaveBeenCalled();
});

it("marks a minimized card when a check is off, with the whole line in its hint, and nothing else", async () => {
  const mark = () => document.querySelector<HTMLElement>("[data-without-mark]");
  await draw({ minimized: true, wentWithout: NAMES, withoutRefuses: true }, () => <TerminalNode nodeId="n1" />);
  expect(line()).toBeNull();
  expect(mark()!.getAttribute("aria-label")).toBe(`A check of this project is off for this agent: Something waits for your approval, so it works without ${NAMES}`);
  await act(async () => mark()!.click());
  expect(openSettings).toHaveBeenCalledExactlyOnceWith("library");
  await act(async () => updateSession("n1", { withoutRefuses: undefined, withoutFault: true }));
  expect(mark()).toBeNull();
  await act(async () => updateSession("n1", { withoutFault: undefined }));
  expect(mark()).toBeNull();
});
