// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@/ipc/db";
import { projectsStore } from "@/store/projects";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { setAnswerHold } from "@/lib/answerHold";
import { emptySettings, worktreeSettingsStore } from "../projectSettings";
import FreshChatDialog from "./FreshChatDialog";
import { askFresh, freshStore } from "./freshStore";
import { SetupApproval } from "./SetupApproval";

// What a press does, not when it counts: that is unreadAnswers.test.tsx's.
setAnswerHold(0);

const app = vi.hoisted(() => ({ make: vi.fn(), addChat: vi.fn(), openView: vi.fn(), branches: vi.fn(), file: vi.fn(), commands: vi.fn(), approve: vi.fn(), run: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn(), canvas: vi.fn(), draft: vi.fn() }));
// The Chat view's own empty field, when that is what the person looks at (src/chat/client/worktreeDraft.test.ts).
vi.mock("@/chat/client/worktreeDraft", () => ({ draftInView: app.draft }));
vi.mock("@/canvas/canvasOnScreen", () => ({ canvasOnScreen: app.canvas }));
vi.mock("@/ipc/worktree", () => ({ NO_AGENT: "", worktreeMake: app.make }));
vi.mock("@/engine/placeChat", () => ({ addChat: app.addChat }));
vi.mock("@/chat/chatViewStore", () => ({ showOnCanvas: app.openView }));
vi.mock("sonner", () => ({ toast: { success: app.success, warning: app.warning } }));
vi.mock("@/lib/errorToast", async (original) => ({ ...(await original<object>()), toastError: app.error }));
vi.mock("../ipc", () => ({ worktreeBranches: app.branches, worktreeProjectFile: app.file, worktreeSetupCommands: app.commands, worktreeApproveSetup: app.approve, worktreeRunSetup: app.run }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
const step = () => document.querySelector("[data-fresh-chat]")?.getAttribute("data-fresh-chat") ?? null;
const approval = () => document.querySelector("[data-setup-approval]");
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((each) => each.textContent === text);
const click = (text: string) => act(async () => button(text)!.click());
async function ask(words = "Fix the sign-in page!") {
  await act(async () => askFresh());
  await act(async () => {
    const field = document.querySelector<HTMLInputElement>("input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  app.make.mockResolvedValue({ path: "C:/api.worktrees/fix", branch: "me/fix-the-sign-in-page", commit: "abc", filling: [] });
  app.branches.mockResolvedValue([{ name: "main", isDefault: true }]);
  app.file.mockResolvedValue({ setup: [], branchPrefix: "me" });
  app.commands.mockResolvedValue([]);
  app.approve.mockResolvedValue(undefined);
  app.run.mockResolvedValue([]);
  app.addChat.mockResolvedValue("n1");
  app.draft.mockReturnValue(false);
  worktreeSettingsStore.setState({ stored: emptySettings });
  freshStore.setState({ state: null, shown: false });
  projectsStore.setState({ view: "project", activeId: "p", projects: [{ id: "p", path: "C:/api", name: "api" } as Project] });
  workspacesStore.setState({ projectId: "p", activeId: "w1", workspaces: [{ id: "w1", projectId: "p", kind: "canvas", name: "One", folder: null } as unknown as Workspace] });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root.render(
      <>
        <FreshChatDialog />
        <SetupApproval />
      </>,
    ),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

describe("a new chat in a worktree", () => {
  it("asked for from the Chat view, opens there as the page's own empty field, with no card yet", async () => {
    app.draft.mockReturnValue(true);
    await ask();
    await click("Make it");
    await vi.waitFor(() => expect(app.draft).toHaveBeenCalledExactlyOnceWith({ workspaceId: "w1", branch: "me/fix-the-sign-in-page", cwd: "C:/api.worktrees/fix", words: "Fix the sign-in page!" }));
    expect([app.addChat.mock.calls.length, app.openView.mock.calls.length]).toEqual([0, 0]);
    expect(step()).toBeNull();
  });

  it("opened from a tab that is no canvas, puts the chat on the last canvas", async () => {
    const settings = { id: "s", projectId: "p", kind: "settings", name: "Settings", folder: null } as unknown as Workspace;
    workspacesStore.setState((s) => ({ workspaces: [...s.workspaces, settings], activeId: "s" }));
    app.canvas.mockImplementation(async () => {
      workspacesStore.setState({ activeId: "w1" });
      return {};
    });
    await ask();
    await click("Make it");
    expect(app.addChat.mock.calls[0]![0]).toBe("w1");
  });

  it("names the branch from the words, makes the worktree and opens the chat in it", async () => {
    await ask();
    expect(document.body.textContent).toContain("me/fix-the-sign-in-page");
    await click("Make it");
    expect(app.make).toHaveBeenCalledExactlyOnceWith("C:/api", "", "fix-the-sign-in-page", "me/fix-the-sign-in-page", "main");
    expect(app.addChat).toHaveBeenCalledExactlyOnceWith("w1", expect.anything(), { cwd: "C:/api.worktrees/fix", title: "Fix the sign-in page!" });
    expect(app.openView).toHaveBeenCalledExactlyOnceWith("n1");
    // No command of the project's, so nothing was asked.
    expect([step(), app.run.mock.calls.length]).toEqual([null, 1]);
  });

  it("makes nothing without words, nor while the branches are unread", async () => {
    await ask("  ");
    expect(button("Make it")!.disabled).toBe(true);
    app.branches.mockRejectedValue(new Error("not a repository"));
    await click("Cancel");
    await ask();
    expect(document.body.textContent).toContain("not a repository");
    expect(button("Make it")!.disabled).toBe(true);
  });

  it("keeps the words when the worktree could not be made", async () => {
    app.make.mockRejectedValue(new Error("the disk is full"));
    await ask();
    await click("Make it");
    expect(step()).toBe("failed");
    expect(document.body.textContent).toContain("the disk is full");
    expect(document.querySelector<HTMLInputElement>("input")!.value).toBe("Fix the sign-in page!");
    expect(app.addChat).not.toHaveBeenCalled();
  });

  it("goes on without its window, then leaves the person where they are", async () => {
    let made!: (made: object) => void;
    app.make.mockImplementation(() => new Promise((done) => (made = done)));
    await ask();
    await click("Make it");
    await click("Keep going without this window");
    expect(step()).toBeNull();
    await act(async () => made({ path: "C:/api.worktrees/fix" }));
    expect([app.addChat.mock.calls.length, app.openView.mock.calls.length]).toEqual([1, 0]);
    expect(app.success.mock.calls[0][0]).toBe("A chat is ready on me/fix-the-sign-in-page");
  });
});

describe("the project's commands in a new worktree", () => {
  const COMMANDS = [{ command: "pnpm install", approved: true }, { command: "node setup.js\u202e", approved: false }];

  it("run only after a yes to those not approved yet, each whole and its hidden characters named", async () => {
    app.commands.mockResolvedValue(COMMANDS);
    await ask();
    await click("Make it");
    expect(approval()!.textContent).toContain("api runs these in each new worktree");
    expect([...approval()!.querySelectorAll("code")].map((each) => each.textContent)).toEqual(["node setup.js⟨U+202E⟩"]);
    expect(approval()!.textContent).toContain("characters you cannot see");
    expect(document.activeElement?.textContent).toBe("Don't run");
    expect(app.run).not.toHaveBeenCalled();
    await click("Run");
    // What is approved is the text of the file, not the one drawn.
    expect(app.approve).toHaveBeenCalledExactlyOnceWith("C:/api", ["node setup.js\u202e"]);
    expect(app.run).toHaveBeenCalledExactlyOnceWith("C:/api", "C:/api.worktrees/fix");
    expect(app.openView).toHaveBeenCalledOnce();
  });

  it("do not run on a no: the worktree stands, and the chat still opens there if wanted", async () => {
    app.commands.mockResolvedValue(COMMANDS);
    await ask();
    await click("Make it");
    await click("Don't run");
    expect([app.approve.mock.calls.length, app.run.mock.calls.length, app.addChat.mock.calls.length]).toEqual([0, 0, 0]);
    expect(document.body.textContent).toContain("The worktree is made, on me/fix-the-sign-in-page");
    await click("Open the chat there");
    expect(app.addChat).toHaveBeenCalledOnce();
  });

  it("offer no yes to one too long to be read whole", async () => {
    app.commands.mockResolvedValue([{ command: `echo ${"x".repeat(200_000)}`, approved: false }]);
    await ask();
    await click("Make it");
    expect(button("Run")).toBeUndefined();
    expect(approval()!.textContent).toContain("too long to show whole");
  });

  it("say which one failed and what it printed", async () => {
    app.commands.mockResolvedValue([{ command: "pnpm install", approved: true }]);
    app.run.mockResolvedValue([{ command: "pnpm install", ok: false, output: "ENOSPC: no space left" }]);
    await ask();
    await click("Make it");
    expect(step()).toBe("left");
    expect(document.body.textContent).toContain("ENOSPC: no space left");
    await click("Not now");
    expect([step(), app.addChat.mock.calls.length]).toEqual([null, 0]);
  });
});
