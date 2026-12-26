import { toast } from "sonner";
import { appMessages } from "@/app/messages";
import { messages } from "@/i18n";
import { getSetting, setSetting } from "@/ipc/db";
import { call } from "@/ipc/invoke";
import { openedProjectId } from "@/store/screen";
import { projectsStore } from "@/store/projects";

const SAID = "agents.hooksOnSaid";

/** Says it when `project` is opened; what was said of the user's own settings is not said again for another project. */
async function tell(project: { id: string; path: string }) {
  const by = await call<"project" | "user" | null>("claude_hooks_off_by", { project: project.path });
  if (!by) return;
  const key = by === "user" ? SAID : `${SAID}.${project.id}`;
  if (await getSetting(key)) return;
  const t = messages(appMessages);
  toast.warning(by === "user" ? t.hooksOnInChats : t.hooksOn, { description: t.hooksOnWhy[by] });
  await setSetting(key, true);
}

/**
 * Claude's `disableAllHooks` would turn the delete guard off with the rest, which is said once. A project's switch is
 * overruled in every agent; the person's own only in chats, and a terminal's card says that the delete question is off.
 */
export function installHooksNotice(): () => void {
  let last: string | null = null;
  const look = () => {
    const activeId = openedProjectId();
    const projects = projectsStore.getState().projects;
    if (activeId === last) return;
    const project = projects.find(({ id }) => id === activeId);
    if (activeId && !project) return;
    last = activeId;
    if (project && !project.missing) tell(project).catch((error: unknown) => console.warn("not known whether the hooks are turned off", error));
  };
  look();
  return projectsStore.subscribe(look);
}
