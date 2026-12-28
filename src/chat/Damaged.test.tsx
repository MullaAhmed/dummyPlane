// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { errorToasts } from "@/lib/errorToast.testkit";
import { setAnswerHold } from "@/lib/answerHold";
import { ChatLinkPane } from "./ChatLinkPane";

// What a press does, not when it counts: that is unreadAnswers.test.tsx's.
setAnswerHold(0);

const engine = vi.hoisted(() => ({ link: { phase: "blocked", error: "" } as { phase: string; error?: string }, heard: new Set<() => void>(), restore: vi.fn(), anew: vi.fn(), retryNow: vi.fn() }));
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/engine/link", () => ({
  engineLink: {
    get link() {
      return engine.link;
    },
    onChange: (heard: () => void) => (engine.heard.add(heard), () => engine.heard.delete(heard)),
    retryNow: engine.retryNow,
  },
}));
vi.mock("@/ipc/engine", async (real) => ({ ...(await real<object>()), engineRestoreCopy: engine.restore, engineBeginAnew: engine.anew }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), custom: vi.fn(), dismiss: vi.fn() }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = (month: number, day: number) => new Date(2026, month - 1, day, 14, 5).getTime();
let root: Root;
const $ = (selector: string) => document.body.querySelector<HTMLElement>(selector);
const press = (element: HTMLElement | null | undefined) => act(async () => element!.click());
const inDialog = (name: string) => [...document.body.querySelectorAll<HTMLElement>("[role=dialog] button, [role=alertdialog] button")].find((one) => one.textContent === name);
const link = (next: typeof engine.link) =>
  act(async () => {
    engine.link = next;
    engine.heard.forEach((heard) => heard());
  });
const damaged = (copy: number | "none") => ({ phase: "blocked", error: `engine-damaged: copy=${copy}: The engine database does not read through` });

beforeEach(async () => {
  engine.link = damaged(at(12, 19));
  for (const mock of [engine.restore, engine.anew]) mock.mockReset().mockResolvedValue(undefined);
  engine.retryNow.mockReset();
  vi.mocked(toast.error).mockClear();
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root.render(
      <>
        <ChatLinkPane link={{ state: "error", message: "copy" }} retry={vi.fn()} close={vi.fn()} />
        <ConfirmDialog />
      </>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

describe("a damaged database of the chats", () => {
  it("offers the copy with its date, says nothing is deleted, and does nothing by itself", () => {
    expect($("[data-bring-back]")!.textContent).toBe("Bring back the copy from 19 Dec 2026, 14:05");
    expect(document.body.textContent).toContain("Nothing is deleted");
    expect([engine.restore.mock.calls, engine.anew.mock.calls]).toEqual([[], []]);
  });

  it("brings the copy back on that press, and tries the engine again", async () => {
    await press($("[data-bring-back]"));
    expect(engine.restore).toHaveBeenCalledOnce();
    expect(engine.anew).not.toHaveBeenCalled();
    expect(engine.retryNow).toHaveBeenCalledOnce();
  });

  it("says a copy that was refused too, then offers the one before it, by its own date", async () => {
    engine.restore.mockRejectedValue("engine-failed: the copy does not read through");
    await press($("[data-bring-back]"));
    expect(errorToasts(vi.mocked(toast.error))[0].title).toBe("Could not bring that copy back");
    await link(damaged(at(12, 12)));
    expect($("[data-bring-back]")!.textContent).toContain("12 Dec 2026");
  });

  it("begins with no chats only once that was asked again", async () => {
    await press($("[data-begin-anew]"));
    expect(engine.anew).not.toHaveBeenCalled();
    await press(inDialog("Cancel"));
    expect(engine.anew).not.toHaveBeenCalled();
    await press($("[data-begin-anew]"));
    await press(inDialog("Begin with no chats"));
    expect(engine.anew).toHaveBeenCalledOnce();
    expect(engine.restore).not.toHaveBeenCalled();
  });

  it("offers no copy where there is none", async () => {
    await link(damaged("none"));
    expect($("[data-bring-back]")).toBeNull();
    expect($("[data-begin-anew]")).not.toBeNull();
    expect(document.body.textContent).toContain("there is no copy");
  });

  it("says the engine starts after an answer, not the failure before it, until it is known how it went", async () => {
    await press($("[data-bring-back]"));
    await link({ phase: "connecting" });
    expect(document.body.textContent).toContain("Starting the engine…");
    expect(document.body.textContent).not.toContain("could not reach");
    await link(damaged(at(12, 12)));
    expect($("[data-bring-back]")!.textContent).toContain("12 Dec 2026");
    await link({ phase: "connecting" });
    await link({ phase: "waiting", error: "no free port" });
    expect(document.body.textContent).toContain("The chat could not reach the engine");
  });

  it("leaves every other failure to its own words", async () => {
    await link({ phase: "blocked", error: "engine-failed: no free port" });
    expect($("[data-chats-damaged]")).toBeNull();
    expect(document.body.textContent).toContain("The chat could not reach the engine");
  });
});

it("is answered by one screen only: no other file of the app names the two answers", () => {
  const src = resolve(__dirname, "..");
  const naming = readdirSync(src, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.(test|stories)\.tsx?$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => /\b(bringBackCopy|beginAnew)\b/.test(readFileSync(file, "utf8")))
    .map((file) => relative(src, file).replace(/\\/g, "/"));
  expect(naming.sort()).toEqual(["chat/Damaged.tsx", "engine/damaged.ts"]);
});
