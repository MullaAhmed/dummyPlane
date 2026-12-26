// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { answerConfirm } from "@/components/confirm";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { openLibrary } from "@/libraryPage/libraryPageStore";
import { UserActs } from "@/settings/userActs";
import { projectsStore } from "@/store/projects";
import SkillsSection from "./SkillsSection";
import { showNewSkill, skillsIntentStore } from "./skillsIntentStore";
import { useSkills } from "./skillsStore";
import type { OpenedSkill, ProjectSkill, SkillList } from "./types";
import { dropUnsavedSkill } from "./unsavedSkill";
import { SkillWaits } from "./waiting";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/libraryPage/libraryPageStore", async (real) => ({ ...(await real<typeof import("@/libraryPage/libraryPageStore")>()), openLibrary: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PROJECT = "proj1";
const OTHER = "proj2";
let host: HTMLDivElement;
let root: Root;
let listed: SkillList;
let writeAnswer: unknown;
let asked: { command: string; args: Record<string, unknown> }[];

const skill = (name: string, source: ProjectSkill["source"], description = `About ${name}`): ProjectSkill => ({ name, description, source, extraFiles: 0 });
const opened = (s: ProjectSkill): OpenedSkill => ({ ...s, body: `# ${s.name}\n\nThe steps of ${s.name}.`, text: "", version: `v-${s.name}`, files: [], path: `D:/repo/x/${s.name}` });

beforeEach(() => {
  asked = [];
  listed = { skills: [], skipped: 0 };
  writeAnswer = { status: "saved", version: "v2" };
  mockIPC((command, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    asked.push({ command, args: a });
    switch (command) {
      case "skills_list":
        return listed;
      case "skills_read": {
        const found = listed.skills.find((s) => s.source === a.source && s.name === a.name);
        if (!found) throw { kind: "notFound", message: "skill not found" };
        return opened(found);
      }
      case "skills_write":
        return writeAnswer;
      case "skills_delete":
        return { status: "deleted", kept: "kept-1" };
      case "skills_restore":
        return { status: "restored" };
      case "skills_copy":
        return { status: "copied", files: 1 };
      default:
        return undefined;
    }
  });
  projectsStore.setState({
    projects: [{ id: PROJECT, name: "Repo", path: "D:/repo", position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }],
    activeId: PROJECT,
    view: "project",
  });
  useSkills.setState({ byProject: {} });
  skillsIntentStore.setState({ intent: null });
  for (const id of [PROJECT, OTHER]) dropUnsavedSkill(id);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  answerConfirm(false);
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

async function show() {
  await act(async () =>
    root.render(
      <>
        <SkillsSection />
        <ConfirmDialog />
      </>,
    ),
  );
  await settle();
  await settle();
}

/** Another tab or another section of Settings shown, then this one again: the section is unmounted meanwhile. */
async function leaveAndComeBack(meanwhile?: () => void) {
  await act(async () => root.unmount());
  meanwhile?.();
  root = createRoot(host);
  await show();
}

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const button = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const click = (element: Element | null | undefined) => act(async () => (element as HTMLElement).click());

/** Types into a React-controlled field. */
async function type(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("the Library's Skills", () => {
  it("says what a skill is when the repo has none, and leads to the first one", async () => {
    await show();
    expect($("[data-skills-empty]")).not.toBeNull();
    await click(button("New skill"));
    expect($('[data-skill-editor="new"]')).not.toBeNull();
  });

  it("lists each folder's skills, dummyPlane's own first, and shows the first one read", async () => {
    listed = { skills: [skill("deploy", "dummyplane"), skill("review", "claude")], skipped: 1 };
    await show();
    expect([...document.querySelectorAll<HTMLElement>("[data-skill-row]")].map((el) => el.dataset.skillRow)).toEqual(["dummyplane/deploy", "claude/review"]);
    expect([...document.querySelectorAll<HTMLElement>("[data-kit-group]")].map((el) => el.dataset.kitGroup)).toEqual(["own", "folders"]);
    expect($('[data-skill-detail="dummyplane/deploy"]')).not.toBeNull();
    expect($("[data-skill-body]")?.textContent).toContain("The steps of deploy");
    expect($("[data-skill-edit]")).not.toBeNull();
    expect(document.body.textContent).toContain("1 folder left out");
  });

  it("lists a skill kept in two folders once, its other copy under Advanced", async () => {
    listed = { skills: [skill("deploy", "claude"), skill("deploy", "dummyplane")], skipped: 0 };
    await show();
    expect([...document.querySelectorAll<HTMLElement>("[data-skill-row]")].map((el) => el.dataset.skillRow)).toEqual(["dummyplane/deploy"]);
    await click($("[data-skill-copies] [data-kit-fold]"));
    await click($('[data-skill-copy-in="claude"] button'));
    await settle();
    // The copy is read on its own page, the one row still chosen, and the way back is the same.
    expect($('[data-skill-detail="claude/deploy"]')).not.toBeNull();
    expect($('[data-skill-row="dummyplane/deploy"]')?.getAttribute("aria-current")).toBe("true");
    await click($("[data-skill-copies] [data-kit-fold]"));
    expect($('[data-skill-copy-in="dummyplane"]')).not.toBeNull();
  });

  it("shows another folder's skill with a copy and no edit or delete", async () => {
    listed = { skills: [skill("deploy", "dummyplane"), skill("review", "claude")], skipped: 0 };
    await show();
    await click($('[data-skill-row="claude/review"]'));
    await settle();
    expect($('[data-skill-detail="claude/review"]')).not.toBeNull();
    expect($("[data-skill-edit]")).toBeNull();
    expect($("[data-skill-delete]")).toBeNull();
    expect($("[data-skill-copy]")).not.toBeNull();
  });

  it("makes a new skill from what is typed, its name made valid", async () => {
    listed = { skills: [skill("deploy", "dummyplane")], skipped: 0 };
    await show();
    await click($("[data-new-skill]"));
    const [name] = [...document.querySelectorAll<HTMLInputElement>('[data-skill-editor="new"] input')];
    const [description, body] = [...document.querySelectorAll<HTMLTextAreaElement>('[data-skill-editor="new"] textarea')];
    await type(name, "Release Notes");
    await act(async () => name.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    expect(name.value).toBe("release-notes");
    await type(description, "Use when a release is tagged");
    await type(body, "Read the log.");
    await click($("[data-skill-save]"));
    await settle();
    expect(asked.find((call) => call.command === "skills_write")?.args).toEqual({
      projectId: PROJECT,
      name: "release-notes",
      description: "Use when a release is tagged",
      body: "Read the log.",
      expected: null,
    });
  });

  it("saves and copies with what the app's root gives it, so that they count as the user's", async () => {
    listed = { skills: [skill("review", "claude")], skipped: 0 };
    const acts = {
      writeSkill: vi.fn(async () => ({ status: "saved" as const, version: "v2" })),
      copySkill: vi.fn(async () => ({ status: "copied" as const, files: 1 })),
      runPlugin: vi.fn(),
    };
    await act(async () =>
      root.render(
        <UserActs value={acts}>
          <SkillsSection />
        </UserActs>,
      ),
    );
    await settle();
    await click($("[data-new-skill]"));
    const [name] = [...document.querySelectorAll<HTMLInputElement>('[data-skill-editor="new"] input')];
    const [description] = [...document.querySelectorAll<HTMLTextAreaElement>('[data-skill-editor="new"] textarea')];
    await type(name, "mine");
    await type(description, "When it is mine");
    await click($("[data-skill-save]"));
    await settle();
    expect(acts.writeSkill).toHaveBeenCalledExactlyOnceWith(PROJECT, { name: "mine", description: "When it is mine", body: "" }, null);
    expect(asked.some((call) => call.command === "skills_write")).toBe(false);
  });

  it("says a new skill's name is taken rather than write over it", async () => {
    listed = { skills: [skill("deploy", "dummyplane")], skipped: 0 };
    writeAnswer = { status: "conflict", disk: "v1" };
    await show();
    await click($("[data-new-skill]"));
    const name = $<HTMLInputElement>('[data-skill-editor="new"] input')!;
    const description = $<HTMLTextAreaElement>('[data-skill-editor="new"] textarea')!;
    await type(name, "deploy");
    await type(description, "Ship");
    await click($("[data-skill-save]"));
    await settle();
    expect(document.body.textContent).toContain("A skill named deploy already exists");
    expect($('[data-skill-editor="new"]')).not.toBeNull();
  });

  it("opens on a new skill filled in when a suggestion is accepted", async () => {
    listed = { skills: [skill("deploy", "dummyplane")], skipped: 0 };
    await show();
    await act(async () => showNewSkill(PROJECT, { name: "audit", description: "Run the audit", body: "Steps" }));
    await settle();
    expect($<HTMLInputElement>('[data-skill-editor="new"] input')?.value).toBe("audit");
    const [description, body] = [...document.querySelectorAll<HTMLTextAreaElement>('[data-skill-editor="new"] textarea')];
    expect(description.value).toBe("Run the audit");
    expect(body.value).toBe("Steps");
    expect(skillsIntentStore.getState().intent).toBeNull();
  });

  it("asks before a suggestion's skill replaces unsaved changes: kept, the draft is not opened; discarded, it opens", async () => {
    listed = { skills: [skill("deploy", "dummyplane")], skipped: 0 };
    await show();
    await click($("[data-new-skill]"));
    const nameField = () => $<HTMLInputElement>('[data-skill-editor="new"] input')!;
    await type(nameField(), "mine");
    const saved = vi.fn();
    const draft = { name: "audit", description: "Run the audit", body: "Steps" };
    await act(async () => showNewSkill(PROJECT, draft, saved));
    await act(async () => answerConfirm(false));
    await settle();
    expect(nameField().value).toBe("mine");
    await act(async () => showNewSkill(PROJECT, draft, saved));
    await act(async () => answerConfirm(true));
    await settle();
    expect(nameField().value).toBe("audit");
  });

  it("says an accepted suggestion's skill is saved only once it is, after a change of name too", async () => {
    const saved = vi.fn();
    const draft = { name: "audit", description: "Run the audit", body: "Steps" };
    listed = { skills: [skill("deploy", "dummyplane")], skipped: 0 };
    await show();
    await act(async () => showNewSkill(PROJECT, draft, saved));
    await settle();
    await click(button("Cancel"));
    expect($("[data-skill-editor]")).toBeNull();
    expect(saved).not.toHaveBeenCalled();
    await act(async () => showNewSkill(PROJECT, draft, saved));
    await settle();
    await type($<HTMLInputElement>('[data-skill-editor="new"] input')!, "audit-two");
    await leaveAndComeBack();
    expect(saved).not.toHaveBeenCalled();
    await click($("[data-skill-save]"));
    await settle();
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it("asks before Cancel throws typed text away, and only then", async () => {
    listed = { skills: [skill("deploy", "dummyplane")], skipped: 0 };
    await show();
    await click($("[data-new-skill]"));
    await click(button("Cancel"));
    expect($("[data-skill-editor]")).toBeNull();
    await click($("[data-new-skill]"));
    const name = () => $<HTMLInputElement>('[data-skill-editor="new"] input')!;
    await type(name(), "mine");
    await click(button("Cancel"));
    expect(document.body.textContent).toContain("Discard your changes?");
    await act(async () => answerConfirm(false));
    await settle();
    expect(name().value).toBe("mine");
    await click(button("Cancel"));
    await act(async () => answerConfirm(true));
    await settle();
    expect($("[data-skill-editor]")).toBeNull();
  });

  it("says a skill waits for approval, only when that is known, and leads to the Library", async () => {
    listed = { skills: [skill("deploy", "dummyplane"), skill("review", "claude")], skipped: 0 };
    const reader = vi.fn(async () => [{ path: ".dummyplane/skills/deploy", held: false }]);
    const withReader = async (read: typeof reader) => {
      await act(async () => root.unmount());
      root = createRoot(host);
      await act(async () =>
        root.render(
          <SkillWaits value={read}>
            <SkillsSection />
          </SkillWaits>,
        ),
      );
      await settle();
      await settle();
    };
    await withReader(reader);
    expect(document.body.textContent).toContain("Waiting for your approval. Agents start without it");
    expect(document.body.textContent).not.toContain("Agents get it");
    await click(button("Open the Library"));
    expect(openLibrary).toHaveBeenCalledWith("shared");
    // Another folder's skill of the same state says what it did before.
    await click($('[data-skill-row="claude/review"]'));
    await settle();
    expect($("[data-skill-waits]")).toBeNull();
    // It could not be read: nothing is said of waiting.
    await withReader(vi.fn(async () => Promise.reject(new Error("no"))));
    expect($("[data-skill-waits]")).toBeNull();
    expect(document.body.textContent).toContain("Agents get it");
  });

  describe("a skill left unsaved", () => {
    const nameField = () => $<HTMLInputElement>('[data-skill-editor="new"] input');
    const fields = () => [...document.querySelectorAll<HTMLTextAreaElement>("[data-skill-editor] textarea")];
    const asking = () => document.body.textContent?.includes("Discard your changes?");

    it("is still there on coming back, and still asks before it is left", async () => {
      listed = { skills: [skill("deploy", "dummyplane")], skipped: 0 };
      await show();
      await click($("[data-new-skill]"));
      await type(nameField()!, "mine");
      await type(fields()[1], "Half of the steps");
      await leaveAndComeBack();
      expect(nameField()?.value).toBe("mine");
      expect(fields()[1].value).toBe("Half of the steps");
      await click($('[data-skill-row="dummyplane/deploy"]'));
      expect(asking()).toBe(true);
      await act(async () => answerConfirm(true));
      await settle();
      expect($("[data-skill-editor]")).toBeNull();
      await leaveAndComeBack();
      expect($("[data-skill-editor]")).toBeNull();
    });

    it("keeps an edit with the version it was read at, so a change made meanwhile is not written over", async () => {
      listed = { skills: [skill("audit", "dummyplane"), skill("deploy", "dummyplane")], skipped: 0 };
      await show();
      await click($('[data-skill-row="dummyplane/deploy"]'));
      await settle();
      await click($("[data-skill-edit]"));
      await type(fields()[1], "New steps");
      await leaveAndComeBack();
      expect($('[data-skill-editor="deploy"]')).not.toBeNull();
      expect(fields()[1].value).toBe("New steps");
      await click($("[data-skill-save]"));
      await settle();
      const write = asked.find((call) => call.command === "skills_write");
      expect(JSON.stringify(write?.args)).toContain("New steps");
      expect(write?.args.expected).toBe("v-deploy");
    });

    it("is asked about when a suggestion is accepted from another tab", async () => {
      listed = { skills: [skill("deploy", "dummyplane")], skipped: 0 };
      await show();
      await click($("[data-new-skill]"));
      await type(nameField()!, "mine");
      const saved = vi.fn();
      const accept = () => showNewSkill(PROJECT, { name: "audit", description: "Run the audit", body: "Steps" }, saved);
      await leaveAndComeBack(accept);
      expect(asking()).toBe(true);
      await act(async () => answerConfirm(false));
      await settle();
      expect(nameField()?.value).toBe("mine");
      await leaveAndComeBack(accept);
      await act(async () => answerConfirm(true));
      await settle();
      expect(nameField()?.value).toBe("audit");
    });

    it("may be an accepted suggestion's, nothing typed in it: a second one accepted asks before it takes its place", async () => {
      listed = { skills: [skill("deploy", "dummyplane")], skipped: 0 };
      await leaveAndComeBack(() => showNewSkill(PROJECT, { name: "first", description: "One", body: "1" }));
      await leaveAndComeBack();
      expect(nameField()?.value).toBe("first");
      const saved = vi.fn();
      await leaveAndComeBack(() => showNewSkill(PROJECT, { name: "second", description: "Two", body: "2" }, saved));
      expect(asking()).toBe(true);
      await act(async () => answerConfirm(false));
      await settle();
      expect(nameField()?.value).toBe("first");
    });

    it("is forgotten once saved or cancelled", async () => {
      listed = { skills: [skill("deploy", "dummyplane")], skipped: 0 };
      await show();
      await click($("[data-new-skill]"));
      await type(nameField()!, "mine");
      await click(button("Cancel"));
      await act(async () => answerConfirm(true));
      await settle();
      await leaveAndComeBack();
      expect($("[data-skill-editor]")).toBeNull();
      await click($("[data-new-skill]"));
      await type(nameField()!, "mine");
      await type(fields()[0], "What it is for");
      await click($("[data-skill-save]"));
      await settle();
      await leaveAndComeBack();
      expect($("[data-skill-editor]")).toBeNull();
    });

    it("stays with its own project", async () => {
      await show();
      await click(button("New skill"));
      await type(nameField()!, "mine");
      await act(async () => projectsStore.setState({ activeId: OTHER }));
      await settle();
      expect($("[data-skill-editor]")).toBeNull();
      await act(async () => projectsStore.setState({ activeId: PROJECT }));
      await settle();
      expect(nameField()?.value).toBe("mine");
    });
  });

  it("offers to bring a deleted skill back", async () => {
    listed = { skills: [skill("deploy", "dummyplane")], skipped: 0 };
    const said = vi.spyOn(toast, "success");
    await show();
    await click($("[data-skill-delete]"));
    await act(async () => answerConfirm(true));
    await settle();
    const [, options] = said.mock.calls.at(-1)!;
    expect(options?.duration).toBe(Infinity);
    await act(async () => (options!.action as unknown as { onClick: () => void }).onClick());
    await settle();
    expect(asked.find((call) => call.command === "skills_restore")?.args).toEqual({ projectId: PROJECT, name: "deploy", kept: "kept-1" });
    said.mockRestore();
  });

  it("deletes one of dummyPlane's own once asked, against the version it read", async () => {
    listed = { skills: [skill("deploy", "dummyplane")], skipped: 0 };
    await show();
    await click($("[data-skill-delete]"));
    await act(async () => answerConfirm(true));
    await settle();
    expect(asked.find((call) => call.command === "skills_delete")?.args).toEqual({ projectId: PROJECT, name: "deploy", expected: "v-deploy" });
  });
});
