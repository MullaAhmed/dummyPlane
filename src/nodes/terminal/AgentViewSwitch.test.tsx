// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { continueAsChat, whyNotConvertible } from "@/engine/continueAsChat";
import { continueAsTerminal, whyNotTerminal } from "@/engine/continueAsTerminal";
import type { TerminalPayload } from "@/nodes/types";
import { markSwitching } from "@/engine/viewSwitch";
import { AgentViewSwitch, hasTwoViews } from "./AgentViewSwitch";

vi.mock("@/engine/continueAsTerminal", () => ({ continueAsTerminal: vi.fn(async () => ({ ok: true })), whyNotTerminal: vi.fn(() => null) }));
vi.mock("@/engine/continueAsChat", () => ({ continueAsChat: vi.fn(async () => ({ ok: true })), whyNotConvertible: vi.fn(() => null) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base = { title: "Quill", name: "Quill", agent: "claude", cwd: "C:/example-project", shell: "default", command: "" } as const;
/** A chat: its thread is the engine's. */
const chat: TerminalPayload = { ...base, engine: { threadId: "thread-quill", model: "claude-sonnet-5-6" } };
/** A chat in terminal view: its engine side aside, its session the terminal's. */
const aside: TerminalPayload = { ...base, sessionId: "s-quill", underChat: true, chatAside: { threadId: "thread-quill", model: "claude-sonnet-5-6", sessionId: "s-quill", asideAt: "2026-12-22T14:00:00.000Z" } };

beforeEach(() => {
  vi.mocked(whyNotTerminal).mockReturnValue(null);
  vi.mocked(whyNotConvertible).mockReturnValue(null);
});

afterEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = "";
});

async function mount(payload: TerminalPayload) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<AgentViewSwitch nodeId="quill" payload={payload} />));
  const part = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  const click = (label: string) => act(async () => part(label).click());
  return { host, part, click, unmount: () => act(async () => root.unmount()) };
}

describe("hasTwoViews", () => {
  it("is true for a Claude chat, one in terminal view, and an old Claude terminal with a conversation", () => {
    expect(hasTwoViews(chat)).toBe(true);
    expect(hasTwoViews(aside)).toBe(true);
    expect(hasTwoViews({ ...base, sessionId: "s-old" })).toBe(true);
  });

  it("is false for a shell, a one-shot, the Decider, Codex, and a Claude terminal with no conversation yet", () => {
    expect(hasTwoViews({ ...base, agent: "shell", sessionId: "s1" })).toBe(false);
    expect(hasTwoViews({ ...chat, oneShot: true })).toBe(false);
    expect(hasTwoViews({ ...chat, decider: true })).toBe(false);
    expect(hasTwoViews({ ...base, agent: "codex", sessionId: "s1" })).toBe(false);
    expect(hasTwoViews({ ...chat, agent: "codex" })).toBe(false);
    expect(hasTwoViews(base)).toBe(false);
  });
});

describe("the Chat | Terminal switch", () => {
  it("shows Chat pressed for a chat, and the Terminal part as a way to go", async () => {
    const view = await mount(chat);
    expect(view.host.querySelector("[data-agent-view]")?.getAttribute("data-agent-view")).toBe("chat");
    expect(view.part("Chat").getAttribute("aria-pressed")).toBe("true");
    expect(view.part("Terminal").getAttribute("aria-pressed")).toBe("false");
    expect(view.part("Terminal").hasAttribute("aria-disabled")).toBe(false);
    await view.unmount();
  });

  it("shows Terminal pressed for a chat in terminal view, and the Chat part as a way back", async () => {
    const view = await mount(aside);
    expect(view.host.querySelector("[data-agent-view]")?.getAttribute("data-agent-view")).toBe("terminal");
    expect(view.part("Terminal").getAttribute("aria-pressed")).toBe("true");
    expect(view.part("Chat").getAttribute("aria-pressed")).toBe("false");
    expect(view.part("Chat").hasAttribute("aria-disabled")).toBe(false);
    await view.unmount();
  });

  it("goes to the terminal view on a press of Terminal", async () => {
    const view = await mount(chat);
    await view.click("Terminal");
    expect(continueAsTerminal).toHaveBeenCalledWith("quill");
    expect(continueAsChat).not.toHaveBeenCalled();
    expect(whyNotTerminal).toHaveBeenCalledWith("quill");
    await view.unmount();
  });

  it("goes back to the chat view on a press of Chat", async () => {
    const view = await mount(aside);
    await view.click("Chat");
    expect(continueAsChat).toHaveBeenCalledWith("quill");
    expect(continueAsTerminal).not.toHaveBeenCalled();
    expect(whyNotConvertible).toHaveBeenCalledWith("quill");
    await view.unmount();
  });

  it("does nothing on a press of the part already pressed", async () => {
    const view = await mount(chat);
    await view.click("Chat");
    expect(continueAsTerminal).not.toHaveBeenCalled();
    expect(continueAsChat).not.toHaveBeenCalled();
    await view.unmount();
  });

  it("greys Terminal while its chat cannot go, and a press calls nothing", async () => {
    vi.mocked(whyNotTerminal).mockReturnValue("It is working: it switches once it rests");
    const view = await mount(chat);
    expect(view.part("Terminal").getAttribute("aria-disabled")).toBe("true");
    // Not `disabled`: a disabled button gets no pointer, so its reason would never show.
    expect(view.part("Terminal").disabled).toBe(false);
    await view.click("Terminal");
    expect(continueAsTerminal).not.toHaveBeenCalled();
    await view.unmount();
  });

  it("greys Chat while its terminal cannot go back, and a press calls nothing", async () => {
    vi.mocked(whyNotConvertible).mockReturnValue("It is working: it switches once it rests");
    const view = await mount(aside);
    expect(view.part("Chat").getAttribute("aria-disabled")).toBe("true");
    await view.click("Chat");
    expect(continueAsChat).not.toHaveBeenCalled();
    await view.unmount();
  });

  it("shows the view it goes to at once, pressed and busy, so a second press does not start another", async () => {
    let finish!: (done: { ok: true }) => void;
    vi.mocked(continueAsTerminal).mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const view = await mount(chat);
    await view.click("Terminal");
    // From the press on, not once its chat's agent has ended (seconds later at worst).
    expect(view.part("Terminal").getAttribute("aria-pressed")).toBe("true");
    expect(view.part("Terminal").getAttribute("aria-busy")).toBe("true");
    expect(view.part("Chat").getAttribute("aria-pressed")).toBe("false");
    expect(view.part("Chat").getAttribute("aria-disabled")).toBe("true");
    await view.click("Terminal");
    await view.click("Chat");
    expect(continueAsTerminal).toHaveBeenCalledTimes(1);
    expect(continueAsChat).not.toHaveBeenCalled();
    await act(async () => finish({ ok: true }));
    expect(view.part("Terminal").hasAttribute("aria-busy")).toBe(false);
    expect(view.part("Terminal").hasAttribute("aria-disabled")).toBe(false);
    await view.unmount();
  });

  it("shows a switch started elsewhere (the palette, the Chat view) the same way, and the way back too", async () => {
    const view = await mount(aside);
    await act(async () => markSwitching("quill", "chat"));
    expect(view.part("Chat").getAttribute("aria-pressed")).toBe("true");
    expect(view.part("Chat").getAttribute("aria-busy")).toBe("true");
    expect(view.part("Terminal").getAttribute("aria-pressed")).toBe("false");
    await act(async () => markSwitching("quill", undefined));
    expect(view.part("Terminal").getAttribute("aria-pressed")).toBe("true");
    expect(view.part("Chat").hasAttribute("aria-busy")).toBe(false);
    await view.unmount();
  });
});

it("answers the pointer on the view it is not in, and takes a press past the 20 px it is drawn at", async () => {
  const view = await mount(chat);
  const classes = [...view.part("Terminal").classList];
  expect(classes).toEqual(expect.arrayContaining(["aria-[pressed=false]:hover:bg-dp-hover", "active:scale-[0.97]", "relative", "after:absolute", "after:-inset-y-1", "h-5"]));
  // A greyed part does neither.
  expect(classes).toEqual(expect.arrayContaining(["aria-disabled:hover:bg-transparent", "aria-disabled:active:!scale-100"]));
  await view.unmount();
});
