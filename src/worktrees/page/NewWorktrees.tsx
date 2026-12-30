import { useEffect, useState } from "react";
import { useStore } from "zustand";
import { InlineProblem } from "@/components/InlineProblem";
import { PanelToggleItem } from "@/components/PanelTabs";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { errorText } from "@/lib/format";
import { FORM_COLUMN, FORM_PAGE, GroupBlock, SETTING_HINT, SettingRow, SettingsGroup } from "@/settings/parts";
import { QuietButton } from "@/shell/buttons";
import { baseBranchFor, type BranchRef } from "../baseBranch";
import { branchFor } from "../branchNames";
import { worktreeBranches, worktreeProjectFile, worktreeSetupCommands, type ProjectFile } from "../ipc";
import { patchProject, projectKey, resolveSettings, saveWorktreeSettings, worktreeSettingsStore, type WorktreeSettings } from "../projectSettings";
import type { SetupCommand } from "../setupApproval";
import { AgentsFolder } from "./AgentsFolder";
import { PROJECT_FILE, worktreesMessages } from "./messages";

const t = worktreesMessages.fresh;
/** The select's value for "the project's default branch": an item's value is never empty. */
const AUTOMATIC = " automatic";

const sentences = (...parts: string[]) => parts.filter(Boolean).join(". ");

export interface Asked<T> {
  reading: boolean;
  value: T | null;
  error: unknown;
}

/** One answer of the app's, read once for `project`. */
function useAsked<T>(ask: (project: string) => Promise<T>, project: string): Asked<T> {
  const [answer, setAnswer] = useState<Asked<T>>({ reading: true, value: null, error: null });
  useEffect(() => {
    let over = false;
    setAnswer({ reading: true, value: null, error: null });
    ask(project).then(
      (value) => !over && setAnswer({ reading: false, value, error: null }),
      (error: unknown) => !over && setAnswer({ reading: false, value: null, error }),
    );
    return () => void (over = true);
  }, [ask, project]);
  return answer;
}

export const useProjectFile = (project: string): Asked<ProjectFile> => useAsked(worktreeProjectFile, project);

/** What a new worktree starts from and is called, here or in every project, and the project's own commands for it. */
export function NewWorktrees({ project, file }: { project: string; file: Asked<ProjectFile> }) {
  const stored = useStore(worktreeSettingsStore, (s) => s.stored);
  const branches = useAsked(worktreeBranches, project);
  const setup = useAsked(worktreeSetupCommands, project);
  const [scope, setScope] = useState<"project" | "everywhere">("project");
  const own = stored.projects[projectKey(project)] ?? {};
  // For every project: its own values alone, as no project's file has a say there.
  const { settings, sources } = scope === "project" ? resolveSettings(stored, project, file.value ?? {}) : resolveSettings({ ...stored, projects: {} }, project);
  const save = (patch: Partial<WorktreeSettings>) =>
    saveWorktreeSettings(scope === "project" ? patchProject(stored, project, { ...own, ...patch }) : { ...stored, everywhere: { ...stored.everywhere, ...patch } });
  const names = (branches.value ?? []).map(({ name }) => name);
  const base = baseBranchFor("", branches.value ?? []);
  return (
    <div className={FORM_PAGE}>
    <div className={FORM_COLUMN}>
      <div className="flex items-center gap-2">
        <span id="worktrees-scope" className="text-(length:--text-ui) text-dp-text-2">
          {t.scope}
        </span>
        <ToggleGroup type="single" aria-labelledby="worktrees-scope" value={scope} onValueChange={(next) => next && setScope(next as typeof scope)}>
          <PanelToggleItem value="project">{t.project}</PanelToggleItem>
          <PanelToggleItem value="everywhere">{t.everywhere}</PanelToggleItem>
        </ToggleGroup>
        {scope === "project" && Object.keys(own).length > 0 && (
          <QuietButton size="sm" onClick={() => saveWorktreeSettings(patchProject(stored, project, null))}>
            {t.reset}
          </QuietButton>
        )}
      </div>
      <AgentsFolder project={project} scope={scope} />
      <div className="flex flex-col gap-2">
        <SettingsGroup label={t.group} data-setting="new-worktrees">
          <SettingRow
            label={t.base}
            hint={sentences(t.baseHint, t.source[sources.baseBranch])}
            control={({ id, describedBy }) => (
              <Select value={settings.baseBranch || AUTOMATIC} onValueChange={(next) => save({ baseBranch: next === AUTOMATIC ? "" : next })}>
                <SelectTrigger id={id} aria-describedby={describedBy} className="w-56">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={AUTOMATIC}>{scope === "project" && branches.value ? t.automaticIs(base) : t.automatic}</SelectItem>
                  {branchChoices(names, settings.baseBranch).map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
          <Prefix key={scope} value={settings.branchPrefix} source={t.source[sources.branchPrefix]} save={(branchPrefix) => save({ branchPrefix })} />
        </SettingsGroup>
        {branches.error !== null && <InlineProblem place="list" title={t.branchesFailed} error={errorText(branches.error)} />}
      </div>
      <SettingsGroup label={t.setup} data-setting="worktree-setup">
        <Setup setup={setup} file={file} />
      </SettingsGroup>
    </div>
    </div>
  );
}

/** The project's branches, with the one set even when this project has none of that name: it is what is set. */
function branchChoices(names: readonly string[], set: string): BranchRef["name"][] {
  return set && !names.includes(set) ? [set, ...names] : [...names];
}

/** Saved when the field is left or Enter is pressed: each letter would be a setting of its own. */
function Prefix({ value, source, save }: { value: string; source: string; save: (prefix: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const keep = () => text.trim() !== value && save(text.trim());
  return (
    <SettingRow
      label={t.prefix}
      hint={sentences(t.prefixHint(branchFor("fix the sign-in page", { existing: [], prefix: text })), source)}
      control={({ id, describedBy }) => (
        <Input id={id} aria-describedby={describedBy} value={text} maxLength={40} spellCheck={false} className="w-56" onChange={(event) => setText(event.target.value)} onBlur={keep} onKeyDown={(event) => event.key === "Enter" && keep()} />
      )}
    />
  );
}

function Setup({ setup, file }: { setup: Asked<SetupCommand[]>; file: Asked<ProjectFile> }) {
  const failed = setup.error ?? file.error;
  if (failed) return <InlineProblem place="list" title={t.setupFailed} next={PROJECT_FILE} error={errorText(failed)} />;
  if (setup.reading) return null;
  const commands = setup.value ?? [];
  if (commands.length === 0)
    return (
      <GroupBlock>
        <p className={SETTING_HINT}>{t.setupNone(PROJECT_FILE)}</p>
      </GroupBlock>
    );
  return (
    <>
      <GroupBlock>
        <p className={SETTING_HINT}>{t.setupHint(PROJECT_FILE)}</p>
      </GroupBlock>
      {commands.map(({ command, approved }) => (
        <div key={command} data-setup-command="" className="flex items-baseline gap-3 py-3">
          <code className="min-w-0 flex-1 font-mono text-xs leading-5 break-words whitespace-pre-wrap text-dp-text select-text">{command}</code>
          <span className="shrink-0 text-xs text-dp-text-2">{approved ? t.approved : t.asked}</span>
        </div>
      ))}
    </>
  );
}
