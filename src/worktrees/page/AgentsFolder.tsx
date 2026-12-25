import { useEffect, useState } from "react";
import { FolderOpen } from "lucide-react";
import { useStore } from "zustand";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { pickFolder } from "@/agents/launchFolder";
import { InlineProblem } from "@/components/InlineProblem";
import { errorText } from "@/lib/format";
import { toastError } from "@/lib/errorToast";
import { GroupBlock, SETTING_HINT, SettingsGroup } from "@/settings/parts";
import { QuietButton } from "@/shell/buttons";
import { agentsFolderStore, chooseAgentsFolder, readAgentsFolder } from "../agentsFolder";
import { shownPath } from "../folders";
import { projectKey } from "../projectSettings";
import { folderMessages as t } from "./folderMessages";

/**
 * Where the project's agents put their worktrees and temporary files: the folder in use, whole, and the choice of
 * another, for this project or for every one (`scope`, the page's own switch). The app says why a folder is refused.
 */
export function AgentsFolder({ project, scope }: { project: string; scope: "project" | "everywhere" }) {
  const read = useStore(agentsFolderStore, (s) => s.folders[projectKey(project)]);
  const [problem, setProblem] = useState<{ title: string; error: unknown } | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setProblem(null);
    readAgentsFolder(project).catch((error: unknown) => setProblem({ title: t.failed, error }));
  }, [project]);
  // A refusal is of the choice just made: the other scope has its own.
  useEffect(() => setProblem((was) => (was?.title === t.refused ? null : was)), [scope]);

  const all = scope === "everywhere";
  const chosen = read ? (all ? read.everywhere : read.project) : null;
  const save = async (folder: string | null) => {
    setSaving(true);
    setProblem(null);
    await chooseAgentsFolder(project, all, folder).catch((error: unknown) => setProblem({ title: t.refused, error }));
    setSaving(false);
  };
  const choose = async () => {
    try {
      const folder = await pickFolder(chosen ?? undefined);
      if (folder) await save(folder);
    } catch (error) {
      toastError(t.pickFailed, { error });
    }
  };
  const shown = !read ? "" : all ? (read.everywhere ? shownPath(read.everywhere) : t.everyDefault) : shownPath(read.folder);
  const source = !read ? "" : all ? (read.everywhere ? t.source.everywhere : t.source.default) : read.project ? t.source.project : read.everywhere ? t.source.everywhere : t.source.default;
  return (
    <div data-agents-folder={scope} className="max-w-2xl">
      <SettingsGroup label={t.title}>
        <GroupBlock className="flex flex-col gap-2">
          <p className={SETTING_HINT}>{t.hint}</p>
          {read && (
            <div className="flex min-w-0 items-start gap-2 rounded-md border border-dp-line px-3 py-2">
              <div className="min-w-0 flex-1">
                <p data-folder-in-use="" className="font-mono text-xs leading-5 break-all text-dp-text select-text">
                  {shown}
                </p>
                <p className="text-xs leading-4 text-dp-text-2">{source}</p>
                {all && read.project && <p className="text-xs leading-4 text-dp-text-2">{t.overridden}</p>}
              </div>
              {!all && (
                <QuietButton size="sm" onClick={() => void revealItemInDir(read.folder).catch((error: unknown) => toastError(t.openFailed, { error }))}>
                  <FolderOpen aria-hidden className="size-3.5" />
                  {t.open}
                </QuietButton>
              )}
            </div>
          )}
          {/* Why a folder is refused is the app's own sentence; what a read failed on is a detail. */}
          {problem && <InlineProblem place="row" title={problem.title} {...(problem.title === t.refused ? { next: errorText(problem.error) } : { error: errorText(problem.error) })} />}
          <div className="flex flex-wrap items-center gap-2">
            <QuietButton data-choose-folder="" size="sm" disabled={!read || saving} onClick={() => void choose()}>
              {t.choose}
            </QuietButton>
            {chosen !== null && (
              <QuietButton size="sm" disabled={saving} onClick={() => void save(null)}>
                {!all && read?.everywhere ? t.resetShared : t.reset}
              </QuietButton>
            )}
            <span className="text-xs text-dp-text-2">{t.stays}</span>
          </div>
        </GroupBlock>
      </SettingsGroup>
    </div>
  );
}
