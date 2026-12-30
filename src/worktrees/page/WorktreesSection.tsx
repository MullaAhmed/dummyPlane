import { useEffect, useRef, useState } from "react";
import { FolderGit2, Plus } from "lucide-react";
import { useStore } from "zustand";
import { EmptyState } from "@/components/EmptyState";
import { Figures } from "@/components/Figures";
import { InlineProblem } from "@/components/InlineProblem";
import { PanelTabsContent } from "@/components/PanelTabs";
import { Button } from "@/components/ui/button";
import { errorText } from "@/lib/format";
import { cn } from "@/lib/utils";
import { EmptyPane, FORM_COLUMN, FORM_PAGE, PAGE_EDGE, SECTION_TAB_PANEL, SectionActions, SectionTabs } from "@/settings/parts";
import { QuietButton } from "@/shell/buttons";
import { useProjects } from "@/store/projects";
import { CleanupGroup, ElsewhereGroup, freeable, GoneGroup, LowDriveBand, lowDrive, RulesGroup, soonOf, SpaceBlock } from "../cleanup/CleanupParts";
import { cleanupMessages as c } from "../cleanup/messages";
import { cleanupRulesStore } from "../cleanup/rules";
import { planOf, useCleanup, type CleanupRead } from "../cleanup/useCleanup";
import { worktreesFolder } from "../folders";
import { askFresh } from "../fresh/freshStore";
import { freshMessages as f } from "../fresh/messages";
import type { Named, Offer, Offers, ProjectFile } from "../ipc";
import { resolveSettings, worktreeSettingsStore } from "../projectSettings";
import { diskSize, worktreesMessages as t } from "./messages";
import { ScratchList } from "./ScratchList";
import { NewWorktrees, useProjectFile, type Asked } from "./NewWorktrees";
import { bringBack, endedWords, putAway, removalStore, removeWorktrees, type RemovalState } from "./removal";
import { RemoveDialog } from "./RemoveDialog";
import { useWorktrees, type WorktreesRead } from "./useWorktrees";
import { CHATS_UNREAD, keptFor, worktreesView } from "./view";
import { WorktreeRow } from "./WorktreeRow";

/** When a list still being read says what takes it so long. */
const LONG_READ_MS = 4000;

/**
 * Settings › Worktrees: those of the open project, the ones that may be removed first, each kept one with every reason,
 * with the room each takes and what the cleanup does with it next (`../cleanup`). Nothing is picked for the person, and
 * a kept one has no way to a removal by hand at all.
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
  const cleanup = useCleanup(project, base, worktrees.reading);
  const on = useStore(cleanupRulesStore, (s) => s.rules?.on === true);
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
            {on && cleanup.available ? c.byItself : t.nothingByItself}
            <QuietButton
              size="sm"
              disabled={worktrees.reading || removing}
              onClick={() => {
                worktrees.look();
                cleanup.look(true);
              }}
            >
              {worktrees.reading ? t.looking : t.again}
            </QuietButton>
          </span>
        )
      }
    >
      <SectionActions>
        <Button type="button" size="sm" data-new-worktree="" onClick={askFresh}>
          <Plus data-icon="inline-start" />
          {f.menu}
        </Button>
      </SectionActions>
      <PanelTabsContent value="list" className={SECTION_TAB_PANEL}>
        <List project={project} base={base} worktrees={worktrees} last={last} cleanup={cleanup} />
      </PanelTabsContent>
      <PanelTabsContent value="fresh" className={SECTION_TAB_PANEL}>
        <NewWorktrees project={project} file={file} />
      </PanelTabsContent>
    </SectionTabs>
  );
}

function List({ project, base, worktrees: { offers, names, reading, error, sizes, look }, last, cleanup }: { project: string; base: string; worktrees: WorktreesRead; last: RemovalState | null; cleanup: CleanupRead }) {
  const removing = last !== null && last.running > 0;
  const cleanupOn = useStore(cleanupRulesStore, (s) => s.rules?.on === true);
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
    return names?.length ? <Judged names={names} /> : <Reading />;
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
  const { space, plans, cleaning, cleanNow } = cleanup;
  const sized = (path: string) => space?.worktrees.find((one) => one.path.replace(/\\/g, "/").toLowerCase() === path.replace(/\\/g, "/").toLowerCase());
  const rowOf = (offer: Offer) => {
    const size = sized(offer.path);
    return { used: size ? `${size.size.atLeast ? "≥ " : ""}${diskSize(size.size.bytes)}` : undefined, soon: soonOf(planOf(plans, offer.path), size) };
  };
  const clean = () => {
    void cleanNow().then(look);
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {last && <Ended state={last} offers={offers} />}
      {space && lowDrive(space) && <LowDriveBand space={space} free={freeable(space, plans)} cleaning={cleaning} available={cleanup.available} cleanNow={clean} />}
      {error !== null && <InlineProblem place="band" title={t.failed} error={errorText(error)} />}
      <div className={FORM_PAGE}>
      <div className={FORM_COLUMN}>
        {space && <SpaceBlock space={space} />}
        <RulesGroup space={space} cleaning={cleaning} available={cleanup.available} cleanNow={clean} />
        {view.forAll && (
          <div role="status" data-worktrees-notice="" className="rounded-lg border border-dp-line p-3 text-(length:--text-ui) leading-5">
            <p className="text-dp-text">{view.forAll === CHATS_UNREAD ? t.chatsUnread : t.allUnread(view.forAll)}</p>
            {view.forAll === CHATS_UNREAD && <p className="text-dp-text-2">{t.chatsUnreadNext}</p>}
          </div>
        )}
        {offers.worktrees.length === 0 && (
          <EmptyPane icon={FolderGit2} title={t.none} data-worktrees-none="">
            {t.noneHint(worktreesFolder(project))}
          </EmptyPane>
        )}
        <CleanupGroup
          id="removable"
          title={t.groups.removable}
          hint={cleanupOn ? c.groups.removableHint : undefined}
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
            <WorktreeRow key={offer.path} offer={offer} offers={offers} view={view} size={sizes[offer.path]} {...rowOf(offer)} project={project} pick={{ on: picked.has(offer.path), disabled: removing, toggle: () => toggle(offer.path) }} />
          ))}
        </CleanupGroup>
        <CleanupGroup id="kept" title={t.groups.kept} count={view.kept.length}>
          {view.kept.map((offer) => (
            <WorktreeRow key={offer.path} offer={offer} offers={offers} view={view} size={sizes[offer.path]} {...rowOf(offer)} project={project} />
          ))}
        </CleanupGroup>
        {space && <ElsewhereGroup elsewhere={space.elsewhere} />}
        <ScratchList project={project} turn={offers} />
        {space && <GoneGroup project={project} gone={space.gone} present={new Set(offers.worktrees.map(({ name }) => name))} back={() => { look(); cleanup.look(true); }} />}
      </div>
      </div>
      {chosen.length > 0 && !removing && (
        <div data-picked-worktrees="" className={cn("flex shrink-0 flex-wrap items-center gap-2 border-t border-dp-line py-3", PAGE_EDGE)}>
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

/** How the last removal goes, or went: what is gone, where files were kept, and what was left with why. */
function Ended({ state: { running, ended }, offers }: { state: RemovalState; offers: Offers }) {
  if (running > 0) {
    return (
      <p role="status" data-removal="running" className={cn("shrink-0 border-b border-dp-line py-3 text-(length:--text-ui) text-dp-text", PAGE_EDGE)}>
        {t.removing(running)}
      </p>
    );
  }
  if (!ended) return null;
  if ("error" in ended) return <InlineProblem place="band" title={t.stopped} error={errorText(ended.error)} action={{ label: t.done.close, onClick: putAway }} />;
  const { removal } = ended;
  return (
    <div role="status" data-removal="ended" className={cn("flex max-h-60 shrink-0 items-start gap-3 overflow-y-auto border-b border-dp-line py-3 text-(length:--text-ui) leading-5", PAGE_EDGE)}>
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

/** The worktrees there are, while each is judged: nothing can be picked before its verdict is in. */
function Judged({ names }: { names: readonly Named[] }) {
  return (
    <div className={FORM_PAGE}>
      <div aria-busy className={FORM_COLUMN}>
        <CleanupGroup id="judged" title={t.groups.judged} hint={t.readingLong} count={names.length}>
          {names.map(({ name, path, branch }) => (
            <li key={path} data-judged={name} className="flex flex-col py-2.5">
              <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-(length:--text-ui) leading-5">
                <span className="font-medium text-dp-text">{name}</span>
                <span className="min-w-0 truncate font-mono text-xs text-dp-text-2">{branch ?? t.noBranch}</span>
              </span>
              <span className="text-xs leading-4 text-dp-text-2">{t.waitsForChats}</span>
            </li>
          ))}
        </CleanupGroup>
      </div>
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
