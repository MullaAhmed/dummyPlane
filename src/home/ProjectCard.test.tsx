// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { open } from "@tauri-apps/plugin-dialog";
import { confirmAction } from "@/components/confirm";
import { getByRole, queryAllByRole } from "@/lib/a11y";
import { goToPlane } from "@/notifications/go";
import { projectsStore, type Project } from "@/store/projects";
import type { HomeAgent } from "./homeView";
import { ProjectCard } from "./ProjectCard";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/notifications/go", () => ({ goToPlane: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@/components/confirm", () => ({ confirmAction: vi.fn(() => Promise.resolve(false)) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actions = (host: Element) => host.querySelector<HTMLElement>('[aria-label="Project actions"]')!;

const project = (missing: boolean): Project => ({ id: "p", name: "api", path: "C:/api", position: 0, lastOpenedAt: 0, workspaceCount: 1, missing, liveAgents: 0 });

async function menuOf(missing: boolean) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ProjectCard project={project(missing)} />));
  await act(async () => actions(host).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  const items = [...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent);
  await act(async () => root.unmount());
  document.body.replaceChildren();
  return items;
}

it("offers Rename for a project that exists, not for a missing one", async () => {
  expect(await menuOf(false)).toContain("Rename");
  expect(await menuOf(true)).not.toContain("Rename");
});

const agent = (id: string, more: Partial<HomeAgent> = {}): HomeAgent => ({
  id,
  name: id,
  task: `Task of ${id}`,
  cli: "claude",
  workspaceId: "w1",
  projectId: "p",
  projectName: "api",
  label: "Working",
  tone: "working",
  since: 1,
  live: true,
  needsYou: false,
  ...more,
});

it("lists its live agents with their task, state word and an agent's own status dot, and each leads to its agent", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ProjectCard project={project(false)} agents={[agent("Thor"), agent("Loki", { label: "Ready", tone: "ready", task: "" })]} />));
  const rows = [...host.querySelectorAll<HTMLElement>("[data-agents] button")];
  expect(rows.map((row) => row.textContent)).toEqual(["ClaudeThorTask of ThorWorking", "ClaudeLokiReady"]);
  expect(rows.map((row) => row.querySelector("[data-status]")!.getAttribute("data-status"))).toEqual(["working", "idle"]);
  expect(host.querySelector("[data-live]")).toBeNull();
  // Above the card's stretched button, never inside it: a press on a row is the agent's, not the project's.
  expect(host.querySelector("[data-agents]")!.className).toContain("z-10");
  const open = vi.spyOn(projectsStore.getState(), "open").mockResolvedValue();
  await act(async () => rows[0].click());
  expect(goToPlane).toHaveBeenCalledWith({ projectId: "p", workspaceId: "w1", nodeId: "Thor" }, "Thor");
  expect(open).not.toHaveBeenCalled();
  open.mockRestore();
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("counts in one line what it does not list: past six, and agents of a canvas not read", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const agents = Array.from({ length: 8 }, (_, i) => agent(`a${i}`));
  await act(async () => root.render(<ProjectCard project={project(false)} agents={agents} unread={1} />));
  expect(host.querySelectorAll("[data-agents] button")).toHaveLength(6);
  expect(host.querySelector("[data-more]")!.textContent).toBe("3 more agents");
  const open = vi.spyOn(projectsStore.getState(), "open").mockResolvedValue();
  await act(async () => host.querySelector<HTMLElement>("[data-more]")!.click());
  expect(open).toHaveBeenCalledWith("p");
  open.mockRestore();
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("says its agents that need the person stand above, and not that none is live", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ProjectCard project={project(false)} above={2} />));
  expect(host.querySelector("[data-live]")!.textContent).toBe("2 listed above");
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("says when it was opened, and its workspaces once there are several, with its path's last folder kept", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ProjectCard project={{ ...project(false), name: "acme-api", path: "C:/Users/demo/src/acme-api", liveAgents: 1, workspaceCount: 2, lastOpenedAt: Date.now() }} />));
  // The path starts where the name does and is cut before its last folder, which stays whole; all of it in its title.
  const path = host.querySelector<HTMLElement>("[data-card-path]")!;
  expect([...path.children].map((part) => part.textContent)).toEqual(["C:/Users/demo/src", "/acme-api"]);
  expect(path.firstElementChild!.className).toContain("shrink-[9999]");
  expect(path.textContent).toBe("C:/Users/demo/src/acme-api");
  const opened = host.querySelector<HTMLElement>("[data-opened]")!;
  expect(opened.textContent).toContain("2 workspaces");
  expect(opened.className).toContain("whitespace-nowrap");
  await act(async () => root.render(<ProjectCard project={project(false)} />));
  expect(host.querySelector("[data-opened]")!.textContent).not.toContain("workspace");
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("says no agent is live, and offers a missing folder's way out", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ProjectCard project={project(false)} />));
  expect(host.querySelector("[data-live]")!.textContent).toBe("No live agent");
  expect(host.querySelector("[data-change-folder]")).toBeNull();
  await act(async () => root.render(<ProjectCard project={project(true)} />));
  const change = host.querySelector<HTMLElement>("[data-change-folder]")!;
  expect(change.textContent).toBe("Change folder");
  // Above the card's own stretched button, never inside it.
  expect(change.className).toContain("z-10");
  expect(getByRole(host, "button", "api").contains(change)).toBe(false);
  vi.mocked(open).mockResolvedValue("C:/moved/api");
  const relocate = vi.spyOn(projectsStore.getState(), "relocate").mockResolvedValue();
  await act(async () => change.click());
  expect(relocate).toHaveBeenCalledWith("p", "C:/moved/api");
  relocate.mockRestore();
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("asks in the app's own dialog before removing a project, and keeps it on Cancel", async () => {
  const remove = vi.spyOn(projectsStore.getState(), "remove").mockResolvedValue();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ProjectCard project={project(false)} />));
  await act(async () => actions(host).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === "Remove from the list")!;
  await act(async () => item.click());
  expect(vi.mocked(confirmAction).mock.calls[0][0]).toMatchObject({ title: "Remove “api” from the list?", destructive: true });
  expect(remove).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  document.body.replaceChildren();
  remove.mockRestore();
});

describe("the card opens through a real button, and its actions never open it", () => {
  const press = (target: Element, key: string) => target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

  async function card(missing = false) {
    const open = vi.spyOn(projectsStore.getState(), "open").mockResolvedValue();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<ProjectCard project={project(missing)} />));
    const done = async () => {
      await act(async () => root.unmount());
      document.body.replaceChildren();
      open.mockRestore();
    };
    return { host, open, done };
  }

  it("opens the project from a native button named after it, stretched over the card", async () => {
    const { host, open, done } = await card();
    const self = getByRole(host, "button", "api");
    // A <button>: Enter and Space are the browser's own, no role="button" to restate them.
    expect(self.tagName).toBe("BUTTON");
    expect(self.className).toContain("after:inset-0");
    await act(async () => self.click());
    expect(open).toHaveBeenCalledTimes(1);
    // Its path describes it; the card as a whole is no longer one big button.
    expect(document.getElementById(self.getAttribute("aria-describedby")!)!.textContent).toBe("C:/api");
    expect(host.querySelector('[role="button"]')).toBeNull();
    await done();
  });

  it("keeps the actions menu and the name field out of the button, above its stretched layer", async () => {
    const { host, done } = await card();
    const self = getByRole(host, "button", "api");
    expect(self.contains(actions(host))).toBe(false);
    expect(actions(host).className).toContain("z-10");
    await act(async () => press(actions(host), "Enter"));
    await act(async () => getByRole(document.body, "menuitem", "Rename").click());
    // Once the menu has closed and handed focus around, the field is still there, with the keyboard.
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 60)));
    const field = host.querySelector("input")!;
    expect(field.getAttribute("aria-label")).toBe("Project name");
    expect(field.className).toContain("z-10");
    expect(document.activeElement).toBe(field);
    expect(host.querySelector("[data-open-project]")).toBeNull();
    await done();
  });

  it("says why a missing project does not open, and does nothing", async () => {
    const { host, open, done } = await card(true);
    const self = getByRole(host, "button", "api");
    expect(self.getAttribute("aria-disabled")).toBe("true");
    const described = self.getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id)!.textContent);
    expect(described).toContain("Folder not found");
    await act(async () => self.click());
    expect(open).not.toHaveBeenCalled();
    await done();
  });

  it("opens the actions menu on Enter on its button, not the project", async () => {
    const { host, open, done } = await card();
    await act(async () => press(getByRole(host, "button", "Project actions"), "Enter"));
    expect(queryAllByRole(document.body, "menuitem").length).toBeGreaterThan(0);
    expect(open).not.toHaveBeenCalled();
    await done();
  });

  it.each(["Rename", "Remove from the list"])("runs %s on Enter in the menu without opening the project", async (item) => {
    const { host, open, done } = await card();
    await act(async () => press(getByRole(host, "button", "Project actions"), "Enter"));
    await act(async () => press(getByRole(document.body, "menuitem", item), "Enter"));
    expect(open).not.toHaveBeenCalled();
    await done();
  });
});
