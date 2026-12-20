/** What the browser's screens read of the engine: the link to it, and the project of a chat's folder. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { useStore } from "zustand";
import { sameFolder } from "@/engine/engine";
import { engineLink } from "@/engine/link";
import { shellStore } from "@/engine/roster";
import type { EngineLink } from "@/engine/supervisor";
import { workplaceOf } from "@/engine/workplace";

const subscribe = (heard: () => void) => engineLink.onChange(heard);

export const useEngineLink = (): EngineLink => useSyncExternalStore(subscribe, () => engineLink.link);

/** The folder of the project a chat's folder belongs to: a worktree's is its main checkout's. Null until it is read. */
export function useProjectFolder(cwd: string | undefined): string | null {
  const [found, setFound] = useState<{ cwd: string; project: string } | null>(null);
  useEffect(() => {
    if (!cwd) return;
    let over = false;
    void workplaceOf(cwd).then(({ project }) => !over && setFound({ cwd, project }));
    return () => {
      over = true;
    };
  }, [cwd]);
  return found && found.cwd === cwd ? found.project : null;
}

/** The engine's project of that folder, once its list has one. Looked up, never made. */
export const useEngineProject = (folder: string | null): string | null =>
  useStore(shellStore, (s) => (folder === null ? null : (Object.values(s.shell.projects).find((project) => sameFolder(project.workspaceRoot, folder))?.id ?? null)));
