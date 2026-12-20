// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { EngineBusy } from "@/engine/removeEngine";
import { EngineGroup } from "./EngineGroup";

const fake = vi.hoisted(() => ({ remove: vi.fn(), here: vi.fn(), success: vi.fn(), wanted: [] as ((link: { phase: string }) => void)[] }));
vi.mock("@excalidraw/excalidraw", () => ({}));
// Never the real one: nothing of this PC is removed by a test, and its commands are not there to be called.
vi.mock("@/ipc/removeEngine", () => ({ engineRunning: vi.fn(), engineRemoveDownloads: vi.fn(), engineOnThisPc: fake.here }));
vi.mock("@/engine/removeEngine", async (original) => ({ ...(await original<object>()), removeEngine: fake.remove, engineOnThisPc: fake.here }));
vi.mock("@/engine/link", () => ({
  engineLink: {
    onChange: (listener: (link: { phase: string }) => void) => {
      fake.wanted.push(listener);
      return () => undefined;
    },
  },
}));
vi.mock("sonner", () => ({ toast: { success: fake.success } }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

beforeEach(async () => {
  fake.remove.mockReset().mockResolvedValue([]);
  fake.here.mockReset().mockResolvedValue(true);
  fake.success.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () =>
    root.render(
      <TooltipProvider>
        <EngineGroup />
      </TooltipProvider>,
    ),
  );
});

afterEach(async () => {
  fake.wanted.length = 0;
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

const row = () => host.querySelector('[data-setting="chat-engine"]')!;
const dialog = () => document.querySelector<HTMLElement>("[data-engine-removal]");
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const press = (text: string) => act(async () => button(text)!.click());
const escape = () => act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
const ask = async () => {
  await press("Remove…");
};

describe("the row and the question", () => {
  it("says what the engine is, and asks first, Cancel with the keyboard", async () => {
    expect(row().textContent).toContain("Chat engineThe program that runs your chats. Downloaded once, about 200 MB.");
    expect(dialog()).toBeNull();
    await ask();
    expect(dialog()?.textContent).toContain("Remove the engine?");
    expect(dialog()?.textContent).toContain("Its programs and its browser are removed");
    expect(dialog()?.textContent).toContain("Your chats and boards, your settings and saved sign-ins stay");
    expect(dialog()?.textContent).toContain("downloads it again, about 200 MB");
    expect(document.activeElement).toBe(button("Cancel"));
    await press("Cancel");
    expect(dialog()).toBeNull();
    expect(fake.remove).not.toHaveBeenCalled();
  });

  it("is busy while it removes, once, and cannot be closed meanwhile", async () => {
    let done!: (stayed: string[]) => void;
    fake.remove.mockReturnValue(new Promise((resolve) => (done = resolve)));
    await ask();
    await press("Remove");
    expect(button("Removing…")?.getAttribute("aria-busy")).toBe("true");
    await press("Removing…");
    await press("Cancel");
    await escape();
    expect(dialog()).not.toBeNull();
    expect(fake.remove).toHaveBeenCalledTimes(1);
    await act(async () => done([]));
    expect(dialog()).toBeNull();
  });

  it("says it is removed, and offers it no more", async () => {
    await ask();
    fake.here.mockResolvedValue(false);
    await press("Remove");
    expect(fake.success).toHaveBeenCalledExactlyOnceWith("The engine is removed", undefined);
    expect(button("Remove…")).toBeUndefined();
    expect(row().textContent).toContain("Downloaded with the first chat");
  });

  it("offers it again once a chat got the engine back", async () => {
    await ask();
    fake.here.mockResolvedValue(false);
    await press("Remove");
    fake.here.mockResolvedValue(true);
    await act(async () => fake.wanted.forEach((tell) => tell({ phase: "connected" })));
    expect(button("Remove…")).toBeDefined();
  });

  it("offers nothing to remove where nothing says there is an engine", async () => {
    const asked = () => act(async () => fake.wanted.forEach((tell) => tell({ phase: "off" })));
    fake.here.mockRejectedValue(new Error("no answer"));
    await asked();
    expect(button("Remove…")).toBeUndefined();
    fake.here.mockResolvedValue(false);
    await asked();
    expect(button("Remove…")).toBeUndefined();
    expect(row().textContent).toContain("Downloaded with the first chat");
  });

  it("names the folders that stayed, and keeps the button to try them again", async () => {
    fake.remove.mockResolvedValue(["C:/example-project/engine-programs/1"]);
    await ask();
    await press("Remove");
    const [title, more] = fake.success.mock.calls[0] as [string, { description: { props: { children: string } }; duration: number }];
    expect(title).toBe("The engine is removed");
    expect(more.description.props.children).toBe("These stayed, as something uses them:\nC:/example-project/engine-programs/1");
    expect(more.duration).toBe(Infinity);
    expect(button("Remove…")).toBeDefined();
  });
});

describe("when nothing was removed", () => {
  const refuse = async (error: Error) => {
    fake.remove.mockRejectedValue(error);
    await ask();
    await press("Remove");
  };

  it("says how many chats work and what runs, each text made safe to read, with no way round", async () => {
    await refuse(new EngineBusy(2, [{ chat: "Quill", command: "node server.js\u202E --port 3000" }, { chat: "", command: "npm run watch" }]));
    expect(dialog()?.textContent).toContain("Nothing was removed2 chats work or wait for an answer");
    // Not under "are removed" from the question.
    expect(dialog()?.textContent).not.toContain("are removed");
    expect([...dialog()!.querySelectorAll("code")].map((code) => code.textContent)).toEqual(["node server.js⟨U+202E⟩ --port 3000", "npm run watch"]);
    expect([...dialog()!.querySelectorAll("li > span")].map((name) => name.textContent)).toEqual(["Quill", "A chat with no name"]);
    expect([...dialog()!.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Close"]);
    expect(document.activeElement).toBe(button("Close"));
    await press("Close");
    expect(dialog()).toBeNull();
    expect(button("Remove…")).toBeDefined();
  });

  it("says one chat in the singular", async () => {
    await refuse(new EngineBusy(1));
    expect(dialog()?.textContent).toContain("1 chat works or waits for an answer");
  });

  it("says the engine is being downloaded", async () => {
    await refuse(new EngineBusy(0));
    expect(dialog()?.textContent).toContain("Nothing was removedThe engine is being downloaded");
  });

  it("says it could not tell, with what failed", async () => {
    await refuse(new Error("engine-failed: the list of chats did not come"));
    expect(dialog()?.textContent).toContain("Could not remove the engine");
    expect(dialog()?.textContent).toContain("the list of chats did not come");
    expect(dialog()?.textContent).not.toContain("engine-failed");
    expect(dialog()?.textContent).not.toContain("are removed");
    expect([...dialog()!.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Close"]);
    expect(fake.success).not.toHaveBeenCalled();
  });
});
