import { useCallback, useEffect, useMemo, useState } from "react";
import { Library as LibraryIcon, Plus } from "lucide-react";
import { useStore } from "zustand";
import { loadAccounts, useAccounts } from "@/accounts/store";
import { agentPresetsStore, useAgentPresets } from "@/agentPresets/store";
import { folderName, sameFolder } from "@/agents/launchFolder";
import { EmptyState } from "@/components/EmptyState";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { fleetTypesStore, useFleetTypes } from "@/fleetTypes/store";
import { useMessages } from "@/i18n";
import { listPlugins } from "@/plugins/ipc";
import { EmptyPane, LIST_GROUP_LABEL, ListRow, SIDE_LIST } from "@/settings/parts";
import { waitingAsked } from "@/nodes/without/waitingAsked";
import { useProjects } from "@/store/projects";
import { ExportDialog } from "./ExportDialog";
import { previewShare } from "./ipc";
import { ImportButton } from "./ImportDialog";
import { ItemPage } from "./ItemPage";
import { libraryMessages } from "./messages";
import { ofKind, sharedAs } from "./own";
import { STARTS_HOLD_BACK } from "./setup/holds";
import { TakeBack } from "./setup/TakeBack";
import { useFolders } from "./setup/useFolders";
import { WaitingPage } from "./setup/WaitingPage";
import { setupMessages } from "./setupMessages";
import { placeKey, useSetup, type SetupEntry } from "./setupStore";
import { ShareDialog, type Sharing } from "./ShareDialog";
import { useLibrary } from "./store";
import { LIBRARY_KINDS, type FolderWaits, type ItemRef, type LibraryItem } from "./types";
import { myFleets, myPlugins, myPresets, rowLine, toShare, type Mine, type PluginsRead, type Yours } from "./view";

/*
 * Settings › Library (docs/design/library.md): what the project's people share as its files, down the left, one item's
 * page on the right. First, what of the project's setup waits for the person's approval. Only their own clicks approve,
 * share, take out and export. Nothing here uses an item yet.
 */

/** The row of what waits in the project's own folder, beside the items' ids; in another of its folders, with that. */
const WAITING = "waiting";
const waitingIn = (folder: string) => `${WAITING}\n${folder}`;
const folderOf = (chosen: string | null) => (chosen?.startsWith(`${WAITING}\n`) ? chosen.slice(WAITING.length + 1) : null);

/** What waits, as long as no start asks for approval. */
const NOTHING_WAITS: SetupEntry = { status: "ready", waiting: { waits: [], ask: false, fault: false, subfolders: true } };

export default function LibrarySection() {
  const t = useMessages(libraryMessages);
  const projectId = useProjects((s) => (s.view === "project" ? s.activeId : null));
  const profiles = useAccounts((s) => s.profiles);
  const active = useAccounts((s) => s.active);
  const accountsLoaded = useAccounts((s) => s.loaded);
  useEffect(() => void loadAccounts(), []);
  if (!projectId)
    return (
      <EmptyPane icon={LibraryIcon} title={t.noProject} data-library-no-project="">
        {t.noProjectHint}
      </EmptyPane>
    );
  if (!accountsLoaded) return <EmptyState grace>{t.reading}</EmptyState>;
  const configDir = profiles.find((profile) => profile.id === active)?.configDir ?? null;
  return <ProjectLibrary key={`${projectId}\n${configDir ?? ""}`} projectId={projectId} configDir={configDir} />;
}

/** The plugins installed for the project, read only once something asks for them: the CLI can take minutes to list them. */
function useInstalledPlugins(projectId: string, configDir: string | null) {
  const [read, setRead] = useState<PluginsRead>(null);
  const ask = useCallback(() => {
    setRead((held) => (held === null || held === "error" ? "reading" : held));
  }, []);
  useEffect(() => {
    if (read !== "reading") return;
    listPlugins({ cli: "claude", projectId, ...(configDir ? { configDir } : {}) }).then(setRead, () => setRead("error"));
  }, [read, projectId, configDir]);
  return { read, ask };
}

function ProjectLibrary({ projectId, configDir }: { projectId: string; configDir: string | null }) {
  const t = useMessages(libraryMessages);
  const entry = useLibrary((s) => s.byProject[projectId]);
  const load = useLibrary((s) => s.load);
  const presets = useAgentPresets((s) => s.byProject[projectId]?.presets);
  const fleets = useFleetTypes((s) => s.byProject[projectId]?.types);
  const plugins = useInstalledPlugins(projectId, configDir);
  const [chosen, setChosen] = useState<string | null>(null);
  const [sharing, setSharing] = useState<Sharing | null>(null);
  const [exporting, setExporting] = useState(false);

  const setup = useSetup((s) => (STARTS_HOLD_BACK ? s.byPlace[placeKey(projectId)] : NOTHING_WAITS));
  const loadSetup = useSetup((s) => s.load);
  const read = useCallback(() => {
    void load(projectId, configDir);
    if (STARTS_HOLD_BACK) void loadSetup(projectId);
  }, [load, loadSetup, projectId, configDir]);
  // Files that git, an editor or an agent may change at any time: read when the section opens and when the window is back.
  useEffect(() => {
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, [read]);
  const { folders, approved, again } = useFolders(projectId);
  const own = useProjects((s) => s.projects.find(({ id }) => id === projectId)?.path);
  // Another folder of the project is read when its page opens, and when the window is back.
  const folder = folderOf(chosen);
  const there = useSetup((s) => (folder === null ? undefined : s.byPlace[placeKey(projectId, { folder })]));
  useEffect(() => {
    if (folder === null) return;
    const readIt = () => void loadSetup(projectId, { folder });
    readIt();
    window.addEventListener("focus", readIt);
    return () => window.removeEventListener("focus", readIt);
  }, [folder, loadSetup, projectId]);
  // An agent's line asked to see what waits: shown for the folder it works in, read anew, whatever was open here. Once.
  const asked = useStore(waitingAsked, (s) => s.folder);
  useEffect(() => {
    if (asked === null) return;
    waitingAsked.setState({ folder: null });
    setChosen(own === undefined || sameFolder(asked, own) ? WAITING : waitingIn(asked));
    read();
    if (asked === folder) void loadSetup(projectId, { folder });
    again();
  }, [asked, folder, own, read, again, loadSetup, projectId]);
  useEffect(() => {
    void agentPresetsStore.getState().load(projectId).catch(() => undefined);
    void fleetTypesStore.getState().load(projectId).catch(() => undefined);
  }, [projectId]);

  const items = entry?.items;
  const yours = useMemo<Yours>(() => {
    const list = typeof plugins.read === "object" ? plugins.read : null;
    return { presets: presets ?? [], fleets: fleets ?? [], plugins: list?.plugins ?? [], marketplaces: list?.marketplaces ?? [] };
  }, [presets, fleets, plugins.read]);

  const problem = entry?.status === "error" ? { title: t.readFailed, next: t.readNext, error: entry.error, action: { label: t.retry, onClick: read } } : null;
  const waiting = setup?.waiting;
  // Both are read before the first row is chosen: what waits would take an item's place under the person's eyes.
  if (!items || !setup || (setup.status === "loading" && !waiting)) return problem && !items ? <InlineProblem {...problem} /> : <EmptyState grace>{t.reading}</EmptyState>;

  const waits = waiting && waiting.waits.length > 0 ? waiting : null;
  const picked = items.find((item) => item.id === chosen);
  // Asked for, it is shown with nothing in it as well: an agent's line can be older than the answer.
  const atWaiting = folder === null && (chosen === WAITING || (waits !== null && !picked));
  const shown = atWaiting || folder !== null ? undefined : (picked ?? firstOf(items));
  const others = folders.filter((one) => !one.own);
  /** What was decided in a worktree counts for the project's own folder too, where the same version waits. */
  const decidedThere = () => {
    void loadSetup(projectId);
    again();
  };
  const agentsIn = (path: string) => others.find((one) => sameFolder(one.folder, path))?.agents.map(({ name }) => name) ?? [];
  const share = (mine: Mine) => {
    const own = mine.own([]);
    // The item it would replace as it is shown now: a read on the window's return cannot swap it under the person.
    setSharing({ own, name: mine.name, seen: sharedAs(own, items) ?? null });
  };
  /** What came waits for approval: its page, where the press is. */
  const brought = (first: ItemRef | undefined) => {
    read();
    if (first) setChosen(`shared:${first.kind}:${first.key}`);
  };
  const menu = <ShareMenu projectId={projectId} items={items} yours={yours} plugins={plugins} onShare={share} />;

  return (
    <div data-library className="flex min-h-0 flex-1 flex-col">
      {problem && <InlineProblem place="band" {...problem} />}
      {setup.status === "error" && <InlineProblem place="band" title={setupMessages.waitingFailed} error={setup.error} action={{ label: t.retry, onClick: read }} />}
      {items.length === 0 && !waits && others.length === 0 && !atWaiting && folder === null && approved === 0 ? (
        <EmptyPane icon={LibraryIcon} title={t.empty} data-library-empty="" actions={<>{menu}<ImportButton projectId={projectId} onBrought={brought} /></>}>
          {t.what}
        </EmptyPane>
      ) : (
        <div className="@container flex min-h-0 flex-1">
          <div className={SIDE_LIST}>
            <div className="flex shrink-0 flex-col p-2">{menu}</div>
            <ItemRows items={items} waiting={waits?.waits.length ?? 0} folders={others} chosen={folder !== null ? chosen : atWaiting ? WAITING : (shown?.id ?? null)} onChoose={setChosen} />
            <div className="shrink-0 border-t border-dp-line p-2">
              <ImportButton projectId={projectId} onBrought={brought} className="w-full" />
              <TakeBack projectId={projectId} approved={approved} onTaken={again} />
              <Button type="button" variant="ghost" size="sm" data-library-export onClick={() => setExporting(true)} className="w-full justify-start text-dp-text-2 hover:text-dp-text">
                {t.export}
              </Button>
            </div>
          </div>
          <div className="@container flex min-h-0 min-w-0 flex-1 flex-col">
            {atWaiting && waiting && <WaitingPage projectId={projectId} waiting={waiting} onDecided={again} />}
            {folder !== null &&
              (there?.waiting ? (
                <WaitingPage key={folder} projectId={projectId} at={{ folder, agents: agentsIn(folder) }} waiting={there.waiting} onDecided={decidedThere} />
              ) : there?.status === "error" ? (
                <InlineProblem title={setupMessages.waitingFailed} error={there.error} action={{ label: t.retry, onClick: () => void loadSetup(projectId, { folder }) }} />
              ) : (
                <EmptyState grace>{t.reading}</EmptyState>
              ))}
            {shown && <ItemPage key={shown.id} projectId={projectId} item={shown} items={items} configDir={configDir} onChoose={setChosen} onStale={read} />}
          </div>
        </div>
      )}
      {sharing && <ShareDialog projectId={projectId} sharing={sharing} onShow={setChosen} onClose={() => setSharing(null)} />}
      {exporting && <ExportDialog projectId={projectId} items={items} yours={yours} plugins={plugins} onClose={() => setExporting(false)} />}
    </div>
  );
}

/** The first row of the list, as it is drawn: by kind, in the kinds' order. */
const firstOf = (items: readonly LibraryItem[]): LibraryItem | undefined => LIBRARY_KINDS.flatMap<LibraryItem>((kind) => ofKind(items, kind))[0];

function ItemRows({ items, waiting, folders, chosen, onChoose }: { items: readonly LibraryItem[]; waiting: number; folders: readonly FolderWaits[]; chosen: string | null; onChoose: (id: string) => void }) {
  const t = useMessages(libraryMessages);
  return (
    <nav aria-label={t.listLabel} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
      {waiting > 0 && (
        <ListRow
          chosen={chosen === WAITING}
          aria-current={chosen === WAITING ? "true" : undefined}
          name={setupMessages.waiting}
          nameAside={<span className="font-mono text-xs text-dp-text-2 tabular-nums">{waiting}</span>}
          summary={setupMessages.waitingRow}
          data-waiting-row=""
          onClick={() => onChoose(WAITING)}
        />
      )}
      {folders.length > 0 && (
        <section data-waiting-folders="" aria-labelledby="library-folders" className="not-first:pt-3">
          <h5 id="library-folders" className={LIST_GROUP_LABEL}>
            {setupMessages.otherFolders}
          </h5>
          <ul>
            {folders.map(({ folder, waits, agents }) => {
              const here = chosen !== null && sameFolder(folderOf(chosen) ?? "", folder);
              return (
                <li key={folder}>
                  <ListRow
                    chosen={here}
                    aria-current={here ? "true" : undefined}
                    name={folderName(folder)}
                    nameAside={<span className="font-mono text-xs text-dp-text-2 tabular-nums">{waits}</span>}
                    summary={setupMessages.runsThere(agents.map(({ name }) => name))}
                    data-waiting-folder={folder}
                    onClick={() => onChoose(waitingIn(folder))}
                  />
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {LIBRARY_KINDS.map((kind) => {
        const list = ofKind(items, kind);
        if (list.length === 0) return null;
        return (
          <section key={kind} data-library-group={kind} aria-labelledby={`library-${kind}`} className="not-first:pt-3">
            <h5 id={`library-${kind}`} className={LIST_GROUP_LABEL}>
              {t.kinds[kind]} <span className="ml-1 font-mono font-normal text-dp-text-3 tabular-nums">{list.length}</span>
            </h5>
            <ul>
              {list.map((item) => (
                <li key={item.id}>
                  <ListRow chosen={chosen === item.id} aria-current={chosen === item.id ? "true" : undefined} name={item.name} summary={rowLine(item)} data-library-row={item.id} onClick={() => onChoose(item.id)} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </nav>
  );
}

type Plugins = ReturnType<typeof useInstalledPlugins>;

/** "Share one of yours": presets, fleet types and plugins, each the user's own not shared yet or shared as something else. */
function ShareMenu({ projectId, items, yours, plugins, onShare }: { projectId: string; items: readonly LibraryItem[]; yours: Yours; plugins: Plugins; onShare: (mine: Mine) => void }) {
  const t = useMessages(libraryMessages);
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState(false);
  const presets = useToShare(open, projectId, items, useMemo(() => myPresets(yours), [yours]));
  const fleets = useToShare(open, projectId, items, useMemo(() => myFleets(yours, items), [yours, items]));
  const read = typeof plugins.read === "object" && plugins.read !== null;
  const installed = useToShare(open && asked && read, projectId, items, useMemo(() => myPlugins(yours), [yours]));

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="sm" data-library-share className="justify-start">
          <Plus data-icon="inline-start" />
          {t.shareOwn}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <Kind kind="preset" label={t.kinds.preset} list={presets} onShare={onShare} />
        <Kind kind="fleet" label={t.kinds.fleet} list={fleets} onShare={onShare} />
        <Kind
          kind="plugin"
          label={t.kinds.plugin}
          list={installed}
          waiting={plugins.read === "error" ? t.pluginsFailed : t.readingPlugins}
          onOpen={() => {
            setAsked(true);
            plugins.ask();
          }}
          onShare={onShare}
        />
        {/* The section names skills too: they have no row here, being files already. */}
        <p data-library-skills-share className="max-w-56 px-2 py-1.5 text-xs leading-4 text-dp-text-2">
          {t.skillsShare}
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type Offered = (Mine & { differs: boolean })[] | null;

/** `toShare` of `mine` while the menu is open; null until it is read. */
function useToShare(wanted: boolean, projectId: string, items: readonly LibraryItem[], mine: Mine[]): Offered {
  const [list, setList] = useState<Offered>(null);
  useEffect(() => {
    if (!wanted) return;
    let alive = true;
    void toShare(mine, items, (own) => previewShare(projectId, own)).then((read) => {
      if (alive) setList(read);
    });
    return () => {
      alive = false;
    };
  }, [wanted, projectId, items, mine]);
  return list;
}

function Kind({ kind, label, list, waiting, onOpen, onShare }: { kind: string; label: string; list: Offered; waiting?: string; onOpen?: () => void; onShare: (mine: Mine) => void }) {
  const t = useMessages(libraryMessages);
  return (
    <DropdownMenuSub onOpenChange={(open) => open && onOpen?.()}>
      <DropdownMenuSubTrigger data-share-kind={kind}>
        {label}
        {list !== null && <span className="ml-1 font-mono text-xs text-dp-text-3 tabular-nums">{list.length}</span>}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent aria-label={label} className="max-h-72 w-64 overflow-y-auto">
        {list === null ? (
          <DropdownMenuItem disabled>{waiting ?? t.reading}</DropdownMenuItem>
        ) : list.length === 0 ? (
          <DropdownMenuItem disabled>{t.noneToShare}</DropdownMenuItem>
        ) : (
          list.map((one) => (
            <DropdownMenuItem key={one.id} data-share-mine={one.id} onSelect={() => onShare(one)}>
              <span className="min-w-0 flex-1 truncate">{one.name}</span>
              {one.differs && <span className="shrink-0 text-xs text-dp-text-2">{t.differs}</span>}
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
