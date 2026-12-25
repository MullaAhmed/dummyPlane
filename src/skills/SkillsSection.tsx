import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import { toast } from "sonner";
import { ChevronDown, FolderOpen, Plus, ScrollText } from "lucide-react";
import { confirmAction } from "@/components/confirm";
import { EmptyState } from "@/components/EmptyState";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { cn } from "@/lib/utils";
import { NoteReader } from "@/notes/NoteReader";
import { EmptyPane, LIST_GROUP_LABEL, ListRow, SETTING_HINT, SIDE_LIST } from "@/settings/parts";
import { closeSettings, openSettings } from "@/settings/settingsStore";
import { useUserActs } from "@/settings/userActs";
import { useProjects } from "@/store/projects";
import { deleteProjectSkill, readProjectSkill } from "./ipc";
import { offerSkillBack } from "./offerSkillBack";
import { skillsMessages } from "./messages";
import { skillsIntentStore, takeSkillsIntent } from "./skillsIntentStore";
import { useSkills } from "./skillsStore";
import {
  isValidSkillName,
  MAX_SKILL_DESCRIPTION,
  SKILL_FOLDERS,
  SKILL_SOURCES,
  skillNameFrom,
  type OpenedSkill,
  type SkillDraft,
  type SkillSource,
} from "./types";
import { dropUnsavedSkill, keepUnsavedSkill, unsavedSkill, type SkillEditing } from "./unsavedSkill";
import { useSkillWaitsReader, waitOf, type SkillWait } from "./waiting";

/*
 * Settings › Skills (docs/design/skills.md): the repo's skills, grouped by the folder they live in, dummyPlane's own
 * first, down the left; the chosen one read on the right, its instructions rendered, with what can be done to it in
 * words (Edit, Copy to…, Delete). dummyPlane's own are made, edited and deleted here; any skill is copied to another
 * folder, never over one of that name. Plain on purpose: one list, one page, no tabs.
 */

/** What the right side shows. */
type Pane = { kind: "skill"; source: SkillSource; name: string } | SkillEditing | null;

const EMPTY_DRAFT: SkillDraft = { name: "", description: "", body: "" };

/** A page of the right side: it scrolls as a whole, its fields keeping the room of their focus rings. */
const PAGE = "min-h-0 flex-1 overflow-y-auto px-6 pt-4 pb-6";

export default function SkillsSection() {
  const t = useMessages(skillsMessages);
  const projectId = useProjects((s) => s.activeId);
  return (
    <div data-skills className="flex min-h-0 flex-1 flex-col">
      {projectId ? (
        <ProjectSkills key={projectId} projectId={projectId} />
      ) : (
        <EmptyPane
          icon={FolderOpen}
          title={t.noProjectTitle}
          actions={
            <Button type="button" variant="outline" size="sm" onClick={closeSettings}>
              {t.toProjects}
            </Button>
          }
        >
          {t.noProject}
        </EmptyPane>
      )}
    </div>
  );
}

function ProjectSkills({ projectId }: { projectId: string }) {
  const t = useMessages(skillsMessages);
  const entry = useSkills((s) => s.byProject[projectId]);
  const load = useSkills((s) => s.load);
  // Back on the skill left unsaved when another tab or section was shown, if there is one (`./unsavedSkill`).
  const [pane, setPane] = useState<Pane>(() => unsavedSkill(projectId)?.editing ?? null);
  // Each pane chosen is an editor of its own: a second new skill of the same name never keeps the first one's text.
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    void load(projectId);
  }, [projectId, load]);

  /** Whether the user agrees to lose unsaved changes. */
  const mayDiscard = useCallback(
    () => confirmAction({ title: t.discardTitle, description: t.discardBody, confirm: t.discardConfirm, cancel: t.keepEditing, destructive: true }),
    [t],
  );

  /** Shows `next`, once the user agreed to lose unsaved changes. */
  const leave = useCallback(
    async (next: Pane) => {
      if (unsavedSkill(projectId) && !(await mayDiscard())) return;
      dropUnsavedSkill(projectId);
      // One that comes filled in (an accepted suggestion's) is in no file yet: unsaved before anything is typed.
      if (next?.kind === "new" && next.draft !== EMPTY_DRAFT) keepUnsavedSkill(projectId, { editing: next, draft: next.draft });
      setTurn((n) => n + 1);
      setPane(next);
    },
    [projectId, mayDiscard],
  );

  // What another part of the app asked for (`skillsIntentStore`), read once: a new skill filled in, or one to show. It
  // leaves an editor as a click in the list does, its unsaved changes asked about first.
  const intent = useStore(skillsIntentStore, (s) => s.intent);
  useEffect(() => {
    if (!intent || intent.projectId !== projectId) return;
    const taken = takeSkillsIntent();
    if (!taken) return;
    if (taken.kind === "new") void leave({ kind: "new", draft: taken.draft, onSaved: taken.onSaved });
    else void leave({ kind: "skill", source: taken.source, name: taken.name });
  }, [intent, projectId, leave]);

  const list = entry?.list;
  // Read when the page opens and with each new list (a save, a copy); an approval is given on another section, so coming
  // back reads it again. Undefined while it is read; empty when it cannot be, or with no reader: nothing is said then.
  const readWaits = useSkillWaitsReader();
  const [waits, setWaits] = useState<SkillWait[] | undefined>(readWaits ? undefined : []);
  useEffect(() => {
    if (!readWaits) return;
    let live = true;
    readWaits(projectId).then(
      (read) => live && setWaits(read),
      () => live && setWaits([]),
    );
    return () => {
      live = false;
    };
  }, [readWaits, projectId, list]);
  const skills = list?.skills ?? [];
  const firstRead = !list && entry?.status !== "error";

  if (firstRead) return <EmptyState grace>{t.reading}</EmptyState>;
  if (!list && entry?.status === "error")
    return <InlineProblem title={t.listFailed} next={t.listNext} error={entry.error} action={{ label: t.retry, onClick: () => void load(projectId) }} />;

  // Nothing anywhere, and nothing being made: what a skill is, and the way to make the first one.
  if (skills.length === 0 && pane?.kind !== "new")
    return (
      <EmptyPane
        icon={ScrollText}
        title={t.emptyTitle}
        data-skills-empty=""
        actions={
          <Button type="button" size="sm" onClick={() => void leave({ kind: "new", draft: EMPTY_DRAFT })}>
            <Plus data-icon="inline-start" />
            {t.newSkill}
          </Button>
        }
      >
        {t.emptyBody}
      </EmptyPane>
    );

  // The chosen skill, else the first of the list: a pane is never blank while there is a skill to show.
  const shown: Pane = pane ?? (skills[0] ? { kind: "skill", source: skills[0].source, name: skills[0].name } : null);
  const chosen = shown?.kind === "skill" ? shown : shown?.kind === "edit" ? { source: shown.skill.source, name: shown.skill.name } : null;
  const groups = SKILL_SOURCES.map((source) => ({ source, skills: skills.filter((skill) => skill.source === source) })).filter(
    (group) => group.skills.length > 0 || group.source === "dummyplane",
  );

  return (
    <div className="@container flex min-h-0 flex-1">
      <div className={SIDE_LIST}>
        <div className="flex shrink-0 flex-col items-stretch p-2">
          <Button type="button" variant="outline" size="sm" data-new-skill onClick={() => void leave({ kind: "new", draft: EMPTY_DRAFT })} className="justify-start">
            <Plus data-icon="inline-start" />
            {t.newSkill}
          </Button>
        </div>
        <nav aria-label={t.listLabel} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {groups.map((group) => (
            <section key={group.source} data-skill-folder={group.source} aria-labelledby={`skills-${group.source}`} className="not-first:pt-3">
              <h5 id={`skills-${group.source}`} className={cn(LIST_GROUP_LABEL, "truncate font-mono")} title={t.folders[group.source]}>
                {SKILL_FOLDERS[group.source]}
              </h5>
              {group.skills.length === 0 ? (
                <p className="px-2 pb-1 text-xs text-dp-text-3">{t.noneHere}</p>
              ) : (
                <ul>
                  {group.skills.map((skill) => (
                    <li key={skill.name}>
                      <ListRow
                        chosen={chosen?.source === skill.source && chosen.name === skill.name}
                        aria-current={chosen?.source === skill.source && chosen.name === skill.name ? "true" : undefined}
                        name={skill.name}
                        summary={firstLine(skill.description) || t.noDescription}
                        data-skill-row={`${skill.source}/${skill.name}`}
                        onClick={() => void leave({ kind: "skill", source: skill.source, name: skill.name })}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </nav>
        {(list?.skipped ?? 0) > 0 && <p className="shrink-0 border-t border-dp-line px-3 py-2 text-xs text-dp-text-3">{t.skipped(list?.skipped ?? 0)}</p>}
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {shown?.kind === "skill" ? (
          <SkillDetail
            key={`${shown.source}/${shown.name}`}
            projectId={projectId}
            source={shown.source}
            name={shown.name}
            wait={waits && (waitOf(waits, shown.source, shown.name) ?? null)}
            onEdit={(skill) => setPane({ kind: "edit", skill })}
            onGone={() => setPane(null)}
          />
        ) : shown?.kind === "new" || shown?.kind === "edit" ? (
          <SkillEditor
            key={shown.kind === "new" ? `new:${turn}` : `edit:${shown.skill.name}`}
            projectId={projectId}
            pane={shown}
            onSaved={(name) => {
              dropUnsavedSkill(projectId);
              setPane({ kind: "skill", source: "dummyplane", name });
            }}
            onCancel={async (typed) => {
              if (typed && !(await mayDiscard())) return;
              dropUnsavedSkill(projectId);
              setPane(shown.kind === "edit" ? { kind: "skill", source: "dummyplane", name: shown.skill.name } : null);
            }}
          />
        ) : (
          <EmptyState>{t.pickSkill}</EmptyState>
        )}
      </div>
    </div>
  );
}

const firstLine = (text: string) => text.split(/\r?\n/, 1)[0].trim();

/** A part of the detail or the editor: its label over what it holds. */
function Part({ label, htmlFor, children, hint }: { label: string; htmlFor?: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      {htmlFor ? (
        <label htmlFor={htmlFor} className="dp-label">
          {label}
        </label>
      ) : (
        <h5 className="dp-label">{label}</h5>
      )}
      {hint}
      {children}
    </div>
  );
}

/** The head of the right side: the skill's name, its folder, and what can be done to it. */
function Head({ title, folder, children }: { title: string; folder?: string; children?: ReactNode }) {
  return (
    <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 py-2 pr-4 pl-6">
      <h4 title={title} className="min-w-0 truncate text-sm font-medium text-dp-text">
        {title}
      </h4>
      {folder && <span className="shrink-0 font-mono text-xs text-dp-text-3">{folder}</span>}
      {children && <span className="ml-auto flex shrink-0 items-center gap-1">{children}</span>}
    </header>
  );
}

function SkillDetail({
  projectId,
  source,
  name,
  wait,
  onEdit,
  onGone,
}: {
  projectId: string;
  source: SkillSource;
  name: string;
  /** Why agents start without it; null: nothing says so. Undefined while that is read. */
  wait: SkillWait | null | undefined;
  onEdit: (skill: OpenedSkill) => void;
  onGone: () => void;
}) {
  const t = useMessages(skillsMessages);
  const load = useSkills((s) => s.load);
  const [read, setRead] = useState<{ state: "loading" } | { state: "ready"; skill: OpenedSkill } | { state: "error"; error: unknown }>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setRead({ state: "loading" });
    readProjectSkill(projectId, source, name).then(
      (skill) => live && setRead({ state: "ready", skill }),
      (error: unknown) => live && setRead({ state: "error", error }),
    );
    return () => {
      live = false;
    };
  }, [projectId, source, name, attempt]);

  const { copySkill } = useUserActs();
  const copyTo = async (to: SkillSource) => {
    try {
      const outcome = await copySkill(projectId, name, source, to);
      if (outcome.status === "copied") toast.success(t.copied(name, SKILL_FOLDERS[to]));
      else toast.info(t.copyExists, { description: t.copyExistsWhy(name, SKILL_FOLDERS[to]) });
      void load(projectId);
    } catch (error) {
      toastError(t.copyFailed, { error });
    }
  };

  const remove = async (skill: OpenedSkill) => {
    const yes = await confirmAction({ title: t.deleteTitle(name), description: t.deleteBody, confirm: t.deleteConfirm, cancel: t.cancel, destructive: true });
    if (!yes) return;
    try {
      const outcome = await deleteProjectSkill(projectId, name, skill.version);
      if (outcome.status === "conflict") {
        toastError(t.deleteFailed, { next: t.deleteConflict });
        setAttempt((n) => n + 1);
        return;
      }
      offerSkillBack(projectId, name, outcome.kept);
      onGone();
      void load(projectId);
    } catch (error) {
      toastError(t.deleteFailed, { error });
    }
  };

  const own = source === "dummyplane";
  const skill = read.state === "ready" ? read.skill : null;
  const targets = SKILL_SOURCES.filter((target) => target !== source);

  return (
    <section aria-label={name} data-skill-detail={`${source}/${name}`} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Head title={name} folder={SKILL_FOLDERS[source]}>
        {own && skill && (
          <Button type="button" variant="outline" size="sm" data-skill-edit onClick={() => onEdit(skill)}>
            {t.edit}
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" size="sm" aria-label={t.copyToLabel} data-skill-copy disabled={!skill}>
              {t.copyTo}
              <ChevronDown data-icon="inline-end" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-64">
            <DropdownMenuLabel>{t.copyToLabel}</DropdownMenuLabel>
            {targets.map((target) => (
              <DropdownMenuItem key={target} data-copy-target={target} onSelect={() => void copyTo(target)} className="flex-col items-start gap-0">
                <span className="font-mono text-xs text-dp-text">{SKILL_FOLDERS[target]}</span>
                <span className="text-xs text-dp-text-3">{t.folders[target]}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {own && skill && (
          <Button type="button" variant="ghost" size="sm" data-skill-delete onClick={() => void remove(skill)} className="text-dp-text-2 hover:bg-dp-danger/10 hover:text-dp-danger focus-visible:ring-dp-danger">
            {t.delete}
          </Button>
        )}
      </Head>
      {read.state === "loading" ? (
        <EmptyState grace>{t.readingSkill}</EmptyState>
      ) : read.state === "error" ? (
        <InlineProblem title={t.readFailed} next={t.readNext} error={read.error} action={{ label: t.retry, onClick: () => setAttempt((n) => n + 1) }} />
      ) : (
        <div className={PAGE}>
          <div className="flex max-w-2xl flex-col gap-6">
            {wait === null && <p className={SETTING_HINT}>{own ? t.reach.dummyplane : t.reach.other}</p>}
            {wait && (
              <div data-skill-waits className="flex flex-wrap items-center gap-2">
                <p className="text-(length:--text-ui) leading-5 text-dp-text">{wait.held ? t.heldBack : t.waiting}</p>
                <Button type="button" variant="outline" size="sm" onClick={() => void openSettings("library")}>
                  {t.openLibrary}
                </Button>
              </div>
            )}
            <Part label={t.whenToUse}>
              <p className="text-(length:--text-ui) leading-5 text-pretty text-dp-text">{read.skill.description || t.noDescription}</p>
            </Part>
            <Part label={t.instructions}>
              <div
                data-skill-body
                // The notes' reader, at the card's own edge: its page padding and centred measure give way to the card's.
                className="rounded-lg border border-dp-line text-(length:--text-ui) leading-5 [&_[data-reader]]:px-4 [&_[data-reader]]:py-3 [&_[data-reader]>div]:mx-0 [&_[data-reader]>div]:max-w-none"
              >
                {read.skill.body.trim() ? <NoteReader text={read.skill.body} notes={[]} onOpen={() => {}} onCreate={() => {}} /> : <p className="px-4 py-3 text-dp-text-3">{t.noInstructions}</p>}
              </div>
            </Part>
            {read.skill.files.length > 0 && (
              <Part label={t.files(read.skill.files.length)}>
                <ul className="flex flex-col gap-1 font-mono text-xs text-dp-text-2">
                  {read.skill.files.map((file) => (
                    <li key={file} className="truncate" title={file}>
                      {file}
                    </li>
                  ))}
                </ul>
              </Part>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

type Problem = { title: string; next?: string; error?: unknown } | null;

function SkillEditor({
  projectId,
  pane,
  onSaved,
  onCancel,
}: {
  projectId: string;
  pane: SkillEditing;
  onSaved: (name: string) => void;
  /** `typed`: its fields are not as they were when it opened. */
  onCancel: (typed: boolean) => void;
}) {
  const t = useMessages(skillsMessages);
  const load = useSkills((s) => s.load);
  const { writeSkill } = useUserActs();
  const fresh = pane.kind === "new";
  const start: SkillDraft = fresh ? pane.draft : { name: pane.skill.name, description: pane.skill.description, body: pane.skill.body };
  const [draft, setDraft] = useState<SkillDraft>(() => {
    const unsaved = unsavedSkill(projectId);
    return unsaved?.editing === pane ? unsaved.draft : start;
  });
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);
  const [nameTouched, setNameTouched] = useState(false);
  const ids = { name: useId(), nameHint: useId(), description: useId(), descriptionHint: useId(), body: useId() };

  const change = (patch: Partial<SkillDraft>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    setProblem(null);
    keepUnsavedSkill(projectId, { editing: pane, draft: next });
  };

  const nameOk = isValidSkillName(draft.name);
  const descriptionOk = draft.description.trim().length > 0 && draft.description.length <= MAX_SKILL_DESCRIPTION;
  const canSave = !saving && nameOk && descriptionOk;

  const save = async () => {
    if (!canSave) {
      setNameTouched(true);
      return;
    }
    setSaving(true);
    try {
      const outcome = await writeSkill(projectId, draft, fresh ? null : pane.skill.version);
      if (outcome.status === "conflict") {
        setProblem({ title: fresh ? t.conflictNew(draft.name) : t.conflictEdit });
        return;
      }
      toast.success(t.saved(draft.name));
      void load(projectId);
      if (pane.kind === "new") pane.onSaved?.();
      onSaved(draft.name);
    } catch (error) {
      setProblem({ title: t.saveFailed, next: t.saveNext, error });
    } finally {
      setSaving(false);
    }
  };

  const nameWrong = fresh && (nameTouched || draft.name.length > 0) && !nameOk;
  return (
    <section aria-label={fresh ? t.newTitle : t.editTitle(start.name)} data-skill-editor={fresh ? "new" : start.name} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Head title={fresh ? t.newTitle : t.editTitle(start.name)} folder={SKILL_FOLDERS.dummyplane} />
      <form
        className={PAGE}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="flex max-w-2xl flex-col gap-6">
          <Part label={t.nameLabel} htmlFor={ids.name}>
            {fresh ? (
              <>
                <Input
                  id={ids.name}
                  value={draft.name}
                  autoFocus={!draft.name}
                  aria-invalid={nameWrong || undefined}
                  aria-describedby={ids.nameHint}
                  spellCheck={false}
                  placeholder="release-notes"
                  onChange={(e) => change({ name: e.currentTarget.value })}
                  // A name typed freely is made one the format takes: "Release Notes" becomes release-notes.
                  onBlur={() => {
                    setNameTouched(true);
                    if (draft.name && !isValidSkillName(draft.name)) change({ name: skillNameFrom(draft.name) });
                  }}
                  className="max-w-sm font-mono"
                />
                <p id={ids.nameHint} role={nameWrong ? "alert" : undefined} className={cn("text-xs", nameWrong ? "text-dp-danger" : "text-dp-text-3")}>
                  {nameWrong ? t.nameBad : t.nameHint}
                </p>
              </>
            ) : (
              <p id={ids.name} className="font-mono text-(length:--text-ui) text-dp-text">
                {start.name} <span className="font-sans text-xs text-dp-text-3">· {t.nameFixed}</span>
              </p>
            )}
          </Part>
          <Part
            label={t.descriptionLabel}
            htmlFor={ids.description}
            hint={
              <p id={ids.descriptionHint} className={SETTING_HINT}>
                {t.descriptionHint}
              </p>
            }
          >
            <Textarea
              id={ids.description}
              value={draft.description}
              autoFocus={!fresh || !!draft.name}
              aria-describedby={ids.descriptionHint}
              placeholder={t.descriptionPlaceholder}
              onChange={(e) => change({ description: e.currentTarget.value })}
              rows={3}
              className="min-h-20 text-(length:--text-ui) md:text-(length:--text-ui)"
            />
            <p className={cn("self-end font-mono text-xs tabular-nums", draft.description.length > MAX_SKILL_DESCRIPTION ? "text-dp-danger" : "text-dp-text-3")}>
              {t.descriptionCount(draft.description.length, MAX_SKILL_DESCRIPTION)}
            </p>
          </Part>
          <Part label={t.bodyLabel} htmlFor={ids.body}>
            <Textarea
              id={ids.body}
              value={draft.body}
              spellCheck={false}
              placeholder={t.bodyPlaceholder}
              onChange={(e) => change({ body: e.currentTarget.value })}
              className="min-h-80 font-mono text-(length:--text-ui) md:text-(length:--text-ui)"
            />
          </Part>
          {problem && <InlineProblem place="row" title={problem.title} next={problem.next} error={problem.error} />}
          <div className="flex items-center gap-2">
            <Button type="submit" size="sm" data-skill-save disabled={saving}>
              {saving ? t.saving : t.save}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => onCancel((["name", "description", "body"] as const).some((field) => draft[field] !== start[field]))}>
              {t.cancel}
            </Button>
            {!descriptionOk && draft.description.trim().length === 0 && nameTouched && <span className="text-xs text-dp-danger">{t.descriptionMissing}</span>}
          </div>
        </div>
      </form>
    </section>
  );
}

