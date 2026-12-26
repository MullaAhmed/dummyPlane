/**
 * The engine learns of a folder with its first chat (`ensureProject`), and the Chat view's page lists the engine's
 * projects: a project just opened, with no chat yet, was missing there, and the page offered to add one. While a page
 * is looked at, the project open on screen is made known as its first chat would make it.
 */
import { projectsStore } from "@/store/projects";
import { openedProjectId } from "@/store/screen";
import { ensureProject } from "./engine";
import { engineLink } from "./link";
import { workplaceOf } from "./workplace";

/**
 * Keeps the engine knowing the project open on screen, that one alone, now and as it changes; on an engine that runs, as
 * none is started for it. Returns the end of it. Kept twice at once (the window's page and a browser's), it is still
 * made once: `ensureProject` asks once per folder.
 */
export function keepOpenProject(): () => void {
  let over = false;
  let last: { connection: unknown; folder: string } | undefined;
  const look = () => {
    const connection = engineLink.connection;
    const opened = openedProjectId();
    const open = projectsStore.getState().projects.find((project) => project.id === opened);
    if (!connection || !open || open.missing) return;
    if (last?.connection === connection && last.folder === open.path) return;
    const asked = (last = { connection, folder: open.path });
    const stands = () => !over && last === asked && engineLink.connection === connection;
    workplaceOf(open.path)
      .then(({ project }) => (stands() ? ensureProject(connection, project) : undefined))
      .catch((error: unknown) => {
        // Asked again when the link or the project next changes; its first chat makes it in any case.
        if (last === asked) last = undefined;
        console.warn("the open project is not in the engine's list", error);
      });
  };
  const off = [engineLink.onChange(look), projectsStore.subscribe(look)];
  look();
  return () => {
    over = true;
    for (const end of off) end();
  };
}
