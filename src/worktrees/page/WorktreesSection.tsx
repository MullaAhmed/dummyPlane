import { useEffect, useRef, useState, type ReactNode } from "react";
import { FolderGit2 } from "lucide-react";
import { useStore } from "zustand";
import { EmptyState } from "@/components/EmptyState";
import { Figures } from "@/components/Figures";
import { InlineProblem } from "@/components/InlineProblem";
import { PanelTabsContent } from "@/components/PanelTabs";
import { Button } from "@/components/ui/button";
import { errorText } from "@/lib/format";
import { EmptyPane, GROUP_HEADING, SECTION_TAB_PANEL, SectionTabs } from "@/settings/parts";
import { QuietButton } from "@/shell/buttons";
import { useProjects } from "@/store/projects";
import { worktreesFolder } from "../folders";
import type { Offer, Offers, ProjectFile } from "../ipc";
import { resolveSettings, worktreeSettingsStore } from "../projectSettings";
import { diskSize, worktreesMessages as t } from "./messages";
import { NewWorktrees, useProjectFile, type Asked } from "./NewWorktrees";
import { bringBack, endedWords, putAway, removalStore, removeWorktrees, type RemovalState } from "./removal";
import { RemoveDialog } from "./RemoveDialog";
import { useWorktrees, type WorktreesRead } from "./useWorktrees";
import { CHATS_UNREAD, keptFor, worktreesView } from "./view";
import { WorktreeRow } from "./WorktreeRow";

/** When a list still being read says what takes it so long. */
const LONG_READ_MS = 4000;

/**
 * Settings › Worktrees: those of the open project, the ones that may be removed first, each kept one with every reason.
 * Nothing is removed by itself, nothing is picked for the person, and a kept one has no way to a removal at all.
 */
export default function WorktreesSection() {
  const path = useProjects((s) => (s.view === "project" ? s.projects.find((project) => project.id === s.activeId)?.path : undefined));
  if (!path) return <EmptyPane icon={FolderGit2} title={t.noProject} data-worktrees-no-project="" />;
  return <OfProject key={path} project={path} />;
}

function OfProject({ project }: { project: string }) {
  const stored = useStore(worktreeSettingsStore, (s) => s.stored);
  const file = useProjectFile(project);
  useEffect(() => {
    removalStore.setState({ shown: true });
    return () => removalStore.setState({ shown: false });
  }, []);
  // The branch "main has all of it" is asked of may come from the project's file: the list waits for it.
  if (file.reading) return <EmptyState grace>{t.reading}</EmptyState>;
  return <Tabs project={project} base={resolveSettings(stored, project, file.value ?? {}).settings.baseBranch} file={file} />;
}

function Tabs({ project, base, file }: { project: string; base: string; file: Asked<ProjectFile> }) {
  const [tab, setTab] = useState<"list" | "fresh">("list");
  const worktrees = useWorktrees(project, base);
  const last = useStore(removalStore, (s) => (s.state?.project === project ? s.state : null));
  const removing = last !== null && last.running > 0;
  return (
    <SectionTabs
      value={tab}
      onValueChange={setTab}
      tabs={[
        { value: "list", label: t.tabs.list },
        { value: "fresh", label: t.tabs.fresh },
      ]}
      aside={
        tab === "list" && (
          <span className="flex items-center gap-3 text-xs text-dp-text-2">
            {t.nothingByItself}
            <QuietButton size="sm" disabled={worktrees.reading || removing} onClick={worktrees.look}>
              {worktrees.reading ? t.looking : t.again}
            </QuietButton>
          </span>
        )
      }
    >
      <PanelTabsContent value="list" className={SECTION_TAB_PANEL}>
        <List project={project} base={base} worktrees={worktrees} last={last} />
      </PanelTabsContent>
      <PanelTabsContent value="fresh" className={SECTION_TAB_PANEL}>
        <NewWorktrees project={project} file={file} />
      </PanelTabsContent>
    </SectionTabs>
  );
}

function List({ project, base, worktrees: { offers, reading, error, sizes, look }, last }: { project: string; base: string; worktrees: WorktreesRead; last: RemovalState | null }) {
  const removing = last !== null && last.running > 0;
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [asking, setAsking] = useState<Offer[] | null>(null);
  // A removal that ended changed the folders: what is drawn must be what is there.
  const was = useRef(removing);
  useEffect(() => {
    if (was.current && !removing) look();
    was.current = removing;
  }, [removing, look]);

  if (!offers) {
    if (error) return <InlineProblem title={t.failed} error={errorText(error)} action={{ label: t.retry, onClick: look }} />;
    return <Reading />;
  }
  const view = worktreesView(offers);
  // Only what is listed as removable now: one that changed since it was picked is picked no more.
  const chosen = view.removable.filter(({ path }) => picked.has(path));
  const toggle = (path: string) =>
    setPicked((before) => {
      const next = new Set(before);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  const measured = chosen.flatMap(({ path }) => (sizes[path] && sizes[path] !== "failed" ? [sizes[path]] : []));
  const freed = measured.reduce((sum, { bytes }) => sum + bytes, 0);
  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      {last && <Ended state={last} offers={offers} />}
      {error !== null && <InlineProblem place="band" title={t.failed} error={errorText(error)} />}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        {view.forAll && (
          <div role="status" data-worktrees-notice="" className="mb-6 rounded-lg border border-dp-line p-3 text-(length:--text-ui) leading-5">
            <p className="text-dp-text">{view.forAll === CHATS_UNREAD ? t.chatsUnread : t.allUnread(view.forAll)}</p>
            {view.forAll === CHATS_UNREAD && <p className="text-dp-text-2">{t.chatsUnreadNext}</p>}
          </div>
        )}
        {offers.worktrees.length === 0 && <EmptyPane icon={FolderGit2} title={t.none} data-worktrees-none="">{t.noneHint(worktreesFolder(project))}</EmptyPane>}
        <Group
          id="removable"
          title={t.groups.removable}
          count={view.removable.length}
          aside={
            view.removable.length > 1 && (
              <QuietButton size="sm" disabled={removing} onClick={() => setPicked(chosen.length === view.removable.length ? new Set() : new Set(view.removable.map(({ path }) => path)))}>
                {chosen.length === view.removable.length ? t.clear : t.pickAll}
              </QuietButton>
            )
          }
        >
          {view.removable.map((offer) => (
            <WorktreeRow key={offer.path} offer={offer} offers={offers} view={view} size={sizes[offer.path]} pick={{ on: picked.has(offer.path), disabled: removing, toggle: () => toggle(offer.path) }} />
          ))}
        </Group>
        <Group id="kept" title={t.groups.kept} count={view.kept.length}>
          {view.kept.map((offer) => (
            <WorktreeRow key={offer.path} offer={offer} offers={offers} view={view} size={sizes[offer.path]} />
          ))}
        </Group>
      </div>
      {chosen.length > 0 && !removing && (
        <div data-picked-worktrees="" className="flex shrink-0 flex-wrap items-center gap-2 border-t border-dp-line px-6 py-3">
          <p className="mr-auto text-(length:--text-ui) text-dp-text">
            <Figures text={[t.picked(chosen.length), ...(freed > 0 ? [t.frees(diskSize(freed), measured.some(({ atLeast }) => atLeast))] : [])].join(" · ")} />
          </p>
          <QuietButton size="sm" onClick={() => setPicked(new Set())}>
            {t.clear}
          </QuietButton>
          {/* Asked again while the list is read again: the answer is for what is drawn. */}
          <Button type="button" variant="outline" size="sm" disabled={reading} onClick={() => setAsking(chosen)}>
            {t.remove(chosen.length)}
          </Button>
        </div>
      )}
      {asking && (
        <RemoveDialog
          chosen={asking}
          offers={offers}
          sizes={sizes}
          close={() => setAsking(null)}
          yes={(sure) => {
            setPicked(new Set());
            void removeWorktrees(project, base, sure);
          }}
        />
      )}
    </div>
  );
}

function Group({ id, title, count, aside, children }: { id: string; title: string; count: number; aside?: ReactNode; children: ReactNode }) {
  if (count === 0) return null;
  return (
    <section data-worktree-group={id} aria-labelledby={`worktrees-${id}`} className="mb-6">
      <div className="mb-2 flex min-h-7 items-center gap-2">
        <h4 id={`worktrees-${id}`} className={GROUP_HEADING}>
          {title} <span className="ml-1 font-mono text-xs font-normal text-dp-text-2 tabular-nums">{count}</span>
        </h4>
        {aside && <div className="ml-auto">{aside}</div>}
      </div>
      <ul className="divide-y divide-dp-line overflow-hidden rounded-lg border border-dp-line">{children}</ul>
    </section>
  );
}

/** How the last removal goes, or went: what is gone, where files were kept, and what was left with why. */
function Ended({ state: { running, ended }, offers }: { state: RemovalState; offers: Offers }) {
  if (running > 0) {
    return (
      <p role="status" data-removal="running" className="shrink-0 border-b border-dp-line px-6 py-3 text-(length:--text-ui) text-dp-text">
        {t.removing(running)}
      </p>
    );
  }
  if (!ended) return null;
  if ("error" in ended) return <InlineProblem place="band" title={t.stopped} error={errorText(ended.error)} action={{ label: t.done.close, onClick: putAway }} />;
  const { removal } = ended;
  return (
    <div role="status" data-removal="ended" className="flex max-h-60 shrink-0 items-start gap-3 overflow-y-auto border-b border-dp-line px-6 py-3 text-(length:--text-ui) leading-5">
      <div className="flex min-w-0 flex-1 flex-col gap-1 text-dp-text-2">
        <p className="font-medium text-dp-text">
          <Figures text={endedWords(removal)} />
        </p>
        {removal.moved.map(({ worktree, folder, count }) => (
          <p key={folder}>
            <Figures text={t.done.moved(worktree, count)} /> <span className="font-mono text-xs break-all text-dp-text select-text">{folder.replace(/\\/g, "/")}</span>
          </p>
        ))}
        {(removal.keptRefs ?? []).map(([worktree, refs]) => (
          <p key={worktree}>
            <Figures text={t.done.refs(worktree, refs.length)} /> <span className="font-mono text-xs break-all text-dp-text select-text">{refs.join(", ")}</span>
            <br />
            {t.done.bringBack} <span className="font-mono text-xs break-all text-dp-text select-text">{refs.map(bringBack).join("; ")}</span>
          </p>
        ))}
        {removal.kept.map((offer) => (
          <p key={offer.path}>
            <span className="font-medium text-dp-text">{offer.name}</span> <Figures text={keptFor(offer, { forAll: null }, offers.main).join(" · ")} />
          </p>
        ))}
      </div>
      <QuietButton size="sm" onClick={putAway}>
        {t.done.close}
      </QuietButton>
    </div>
  );
}

/** Still reading; past a few seconds, what takes it so long. */
function Reading() {
  const [long, setLong] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), LONG_READ_MS);
    return () => clearTimeout(timer);
  }, []);
  return <EmptyState grace>{long ? t.readingLong : t.reading}</EmptyState>;
}
