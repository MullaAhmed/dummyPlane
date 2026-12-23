/*
 * The switch: whether agents may use the browser in a project, off until the person turns it on. Turning it on happens
 * here and nowhere else, at the person's click: no tool, no agent, no Decider and no command may reach this file
 * (`access.reach.test.ts` holds it).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import { InlineProblem } from "@/components/InlineProblem";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { readAgentBrowser, setAgentBrowser } from "@/engine/browser/access";
import { ensureProject } from "@/engine/engine";
import { engineLink } from "@/engine/link";
import { shellStore, wantChatList } from "@/engine/roster";
import { useMessages } from "@/i18n";
import { logError } from "@/lib/errorToast";
import { AccentButton, QuietButton } from "@/shell/buttons";
import { SettingRow, SettingsGroup } from "@/settings/parts";
import { useProjects } from "@/store/projects";
import { heardAccess, useAccess } from "./accessStore";
import { browserMessages } from "./messages";
import { useEngineLink, useEngineProject, useProjectFolder } from "./useEngine";

/** What the switch of one project shows and does. `on` is undefined until the engine said. */
function useSwitch(folder: string | null) {
  const link = useEngineLink();
  const projectId = useEngineProject(folder);
  const listed = useStore(shellStore, (s) => s.shell.sequence >= 0);
  const said = useAccess(projectId);
  const [failed, setFailed] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const connected = link.phase === "connected";
  const generation = link.phase === "connected" ? link.generation : 0;

  useEffect(() => {
    const connection = engineLink.connection;
    if (!connection || !projectId) return;
    readAgentBrowser(connection, projectId).then(
      (on) => heardAccess(projectId, on),
      (error: unknown) => logError("the browser's switch was not read", error),
    );
  }, [projectId, generation]);

  return {
    folder,
    connected,
    projectId,
    // A project the engine does not know yet has no switch of its own: agents are refused there.
    on: connected && listed && folder !== null ? (projectId === null ? false : said) : undefined,
    busy,
    failed,
    /** Runs one change the person asked for; on a failure the switch shows what the engine then says. */
    change: async (act: () => Promise<{ projectId: string; on: boolean }>) => {
      setBusy(true);
      setFailed(undefined);
      try {
        const now = await act();
        heardAccess(now.projectId, now.on);
      } catch (error) {
        logError("the browser's switch was not changed", error);
        setFailed(error);
        const connection = engineLink.connection;
        if (connection && projectId) await readAgentBrowser(connection, projectId).then((on) => heardAccess(projectId, on), () => undefined);
      } finally {
        setBusy(false);
      }
    },
  };
}

/** The rules, then the one button that lets agents in. Cancel has the keyboard first. */
function AskDialog({ project, open, onOpenChange, onConfirm }: { project: string; open: boolean; onOpenChange: (open: boolean) => void; onConfirm: () => void }) {
  const t = useMessages(browserMessages).access;
  const no = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        data-browser-access=""
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          no.current?.focus();
        }}
        className="flex max-h-[85vh] flex-col sm:max-w-xl"
      >
        <DialogHeader>
          <DialogTitle>{t.title(project)}</DialogTitle>
        </DialogHeader>
        <ul className="min-h-0 list-disc space-y-1.5 overflow-y-auto pl-5 text-(length:--text-ui) leading-5 text-dp-text">
          {t.rules.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ul>
        {/* The rules first, then when it takes effect. */}
        <DialogDescription>{t.later}</DialogDescription>
        <DialogFooter>
          <QuietButton ref={no} onClick={() => onOpenChange(false)}>
            {t.cancel}
          </QuietButton>
          <AccentButton size="lg" onClick={onConfirm}>
            {t.turnOn}
          </AccentButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The switch's one button, and its dialog. `ensure` makes the engine's project on the person's "Turn on" alone. */
function SwitchButton({ name, sw, describedBy }: { name: string; sw: ReturnType<typeof useSwitch>; describedBy?: string }) {
  const t = useMessages(browserMessages).access;
  const [asking, setAsking] = useState(false);
  if (sw.on === undefined) return null;
  return (
    <>
      {sw.on ? (
        <QuietButton
          disabled={sw.busy}
          aria-describedby={describedBy}
          onClick={() =>
            void sw.change(async () => {
              const connection = engineLink.connection;
              if (!connection || !sw.projectId) throw new Error("The engine is not connected");
              return { projectId: sw.projectId, on: await setAgentBrowser(connection, sw.projectId, false) };
            })
          }
        >
          {t.turnOff}
        </QuietButton>
      ) : (
        <QuietButton disabled={sw.busy} aria-describedby={describedBy} onClick={() => setAsking(true)}>
          {t.letThem}
        </QuietButton>
      )}
      <AskDialog
        project={name}
        open={asking}
        onOpenChange={setAsking}
        onConfirm={() => {
          setAsking(false);
          void sw.change(async () => {
            const connection = engineLink.connection;
            if (!connection || sw.folder === null) throw new Error("The engine is not connected");
            const projectId = sw.projectId ?? (await ensureProject(connection, sw.folder));
            return { projectId, on: await setAgentBrowser(connection, projectId, true) };
          });
        }}
      />
    </>
  );
}

/** The name a project's folder goes by: the open project's own name for its folder, else the folder's. */
function useProjectName(folder: string | null): string {
  const project = useProjects((s) => s.projects.find((one) => one.id === s.activeId));
  if (folder === null) return "";
  const flat = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  if (project && flat(project.path) === flat(folder)) return project.name;
  return folder.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? folder;
}

/** The quiet line of the browser's pane and node, under their head. */
export function AgentAccessLine({ cwd }: { cwd: string }) {
  const t = useMessages(browserMessages).access;
  const folder = useProjectFolder(cwd);
  const sw = useSwitch(folder);
  const name = useProjectName(folder);
  if (sw.on === undefined) return null;
  return (
    <>
      <div data-browser-line={sw.on ? "on" : "off"} className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-dp-line px-3 py-1">
        <p className="min-w-0 flex-1 text-xs text-dp-text-2">{sw.on ? t.can(name) : t.cannot(name)}</p>
        <SwitchButton name={name} sw={sw} />
      </div>
      {sw.failed !== undefined && <InlineProblem place="band" title={t.failed} error={sw.failed} />}
    </>
  );
}

/** The same switch in Settings › Agents, for the project open. Looking at it downloads no engine. `children`: rows of the same group that need no project. */
export function AgentAccessSetting({ children }: { children?: ReactNode }) {
  const t = useMessages(browserMessages).access;
  const project = useProjects((s) => (s.view === "project" ? s.projects.find((one) => one.id === s.activeId) : undefined));
  const folder = project?.path ?? null;
  const sw = useSwitch(folder);
  useEffect(() => {
    if (folder !== null) void wantChatList();
  }, [folder]);
  if (!project) return children ? <SettingsGroup label={t.group}>{children}</SettingsGroup> : null;
  return (
    <SettingsGroup label={t.group}>
      {children}
      <SettingRow
        data-setting="agent-browser"
        label={t.row}
        labels={false}
        hint={sw.on === undefined ? t.afterChat : sw.on ? t.can(project.name) : t.cannot(project.name)}
        control={({ describedBy }) => <SwitchButton name={project.name} sw={sw} describedBy={describedBy} />}
      />
      {sw.failed !== undefined && <InlineProblem place="band" title={t.failed} error={sw.failed} />}
    </SettingsGroup>
  );
}
