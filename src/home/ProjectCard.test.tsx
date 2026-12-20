// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { confirmAction } from "@/components/confirm";
import { getByRole, queryAllByRole } from "@/lib/a11y";
import { agentActivityStore } from "@/store/agentActivity";
import { projectsStore, type Project } from "@/store/projects";
import { ProjectCard } from "./ProjectCard";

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

it("shows its running agents with an agent's own status dot, never a dot of its own", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ProjectCard project={{ ...project(false), liveAgents: 2 }} />));
  const dot = host.querySelector<HTMLElement>("[data-status]")!;
  // Live processes whose activity the app has none of (no ids from an older backend): at rest, the ring a terminal's header shows Ready.
  expect(dot.getAttribute("data-status")).toBe("idle");
  expect(dot.parentElement!.textContent).toBe("2 ready");
  expect(host.querySelectorAll(".rounded-full:not([data-status])")).toHaveLength(0);
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("says what its live agents do in the state words, the one that asks first leading and giving the dot (audit 3 F-64)", async () => {
  agentActivityStore.setState({
    activities: {
      a: { activity: "working", since: 1 },
      b: { activity: "working", since: 1 },
      c: { activity: "waiting", since: 1 },
      d: { activity: "idle", since: 1 },
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ProjectCard project={{ ...project(false), liveAgents: 4, liveAgentIds: ["a", "b", "c", "d"] }} />));
  const dot = host.querySelector<HTMLElement>("[data-status]")!;
  expect(dot.getAttribute("data-status")).toBe("waiting");
  expect(dot.parentElement!.textContent).toBe("1 waiting · 2 working · 1 ready");
  // No room for all on one line: the facts take a second one, and none is cut.
  const facts = dot.parentElement!.parentElement!;
  expect(facts.className).toContain("flex-wrap");
  expect(facts.querySelector(".truncate")).toBeNull();
  // Only the work, only the rest, and never the word that said a process runs.
  await act(async () => root.render(<ProjectCard project={{ ...project(false), liveAgents: 1, liveAgentIds: ["a"] }} />));
  expect(host.querySelector<HTMLElement>("[data-status]")!.getAttribute("data-status")).toBe("working");
  expect(host.textContent).toContain("1 working");
  expect(host.textContent).not.toContain("running");
  agentActivityStore.setState({ activities: {} });
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("shows its facts unbroken, in the text face, and the end of its path, with the project's own letter for a mark", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ProjectCard project={{ ...project(false), name: "acme-api", path: "C:/Users/demo/src/acme-api", liveAgents: 1, workspaceCount: 2, lastOpenedAt: Date.now() }} />));
  // A letter of its own, not the folder every card shared.
  expect(host.querySelector("[data-project-mark]")!.textContent).toBe("a");
  expect(host.querySelector("svg.lucide-folder")).toBeNull();
  // The path is cut at its start (the right-to-left box), whole in its title and under the name.
  const tail = host.querySelector<HTMLElement>("[data-path-tail]")!;
  expect(tail.style.direction).toBe("rtl");
  expect(tail.textContent).toBe("C:/Users/demo/src/acme-api");
  // The facts: no code face on words, none broken inside.
  const facts = host.querySelector<HTMLElement>("[data-status]")!.closest("div.flex")!;
  expect(facts.className).not.toContain("font-mono");
  expect(facts.className).toContain("whitespace-nowrap");
  expect(facts.textContent).toContain("2 workspaces");
  expect(facts.textContent).toContain("1 ready");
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
