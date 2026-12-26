import { useState } from "react";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { errorDetail } from "@/lib/errorToast";
import { FactText } from "@/memory/FactText";
import { MAX_ABOUT_CHARS, MAX_FACT_CHARS, memoryInstructions, memoryInstructionsVersion, memoryLearned, type Fact } from "@/memory/ipc";
import { notesAll, notesRead, notesVersion, type Note } from "@/notes/ipc";
import { isNoteName } from "@/notes/names";
import { NoteReader } from "@/notes/NoteReader";
import { AccentButton } from "@/shell/buttons";
import { listProjectSkills } from "@/skills/ipc";
import { SKILL_FOLDERS, type SkillSource } from "@/skills/types";
import type { FileSession, StudioIo } from "@/studio/fileSession";
import { removeFact, removeNote, saveFact, saveInstructions, saveNote } from "./changes";
import { LeaveDraft } from "./CodeView";
import { draftOf, dropDraft, hasDraft, useDrafts } from "./drafts";
import { AskFirst, Editor } from "./Editor";
import { followerMessages } from "./messages";
import { ListRow, Page, PaneHead, PaneNote } from "./Page";
import { SkillPane } from "./SkillPane";
import { useRead } from "./useRead";

const EVERY_MS = 15_000;
type Shown = { kind: "learned" } | { kind: "instructions" } | { kind: "note"; name: string } | { kind: "newNote" } | { kind: "skill"; source: SkillSource; name: string };

/** The project's memory, to read and to change: the person's instructions, what agents learned, its notes and its skills. */
export function MemoryView({ projectId }: { projectId: string }) {
  const t = followerMessages.memory;
  const [shown, setShown] = useState<Shown>({ kind: "learned" });
  const [query, setQuery] = useState("");
  const drafts = useDrafts();
  const memory = useRead(
    `memory:${projectId}`,
    async () => {
      const [instructions, learned, notes, skills] = await Promise.all([memoryInstructions(projectId), memoryLearned(projectId), notesAll(projectId), listProjectSkills(projectId)]);
      return { instructions: instructions?.text ?? "", facts: learned.facts, notes: notes.notes, skills: skills.skills };
    },
    EVERY_MS,
  );
  if (memory.state !== "ready")
    return (
      <Page listLabel={followerMessages.pages.memory} list={null}>
        {memory.state === "error" ? <InlineProblem place="pane" title={t.failed} error={memory.error} action={{ label: followerMessages.states.retry, onClick: memory.again }} /> : <PaneNote>{followerMessages.loading}</PaneNote>}
      </Page>
    );
  const { instructions, facts, notes, skills } = memory.value;
  const wanted = query.trim().toLowerCase();
  const found = wanted ? facts.filter((fact) => `${fact.about} ${fact.by} ${fact.text}`.toLowerCase().includes(wanted)) : facts;
  const note = shown.kind === "note" ? notes.find((one) => one.name === shown.name) : undefined;
  const openNote = (name: string) => setShown({ kind: "note", name });
  const unsaved = (key: string) => drafts.has(key) && <span className="ml-auto shrink-0 text-xs text-dp-text-2">{followerMessages.edit.unsaved}</span>;
  return (
    <Page
      listLabel={followerMessages.pages.memory}
      list={
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          <ListRow on={shown.kind === "learned"} onClick={() => setShown({ kind: "learned" })}>
            <span className="truncate">{t.learned}</span>
            <span className="ml-auto font-mono text-xs text-dp-text-2 tabular-nums">{facts.length}</span>
          </ListRow>
          <ListRow on={shown.kind === "instructions"} onClick={() => setShown({ kind: "instructions" })}>
            {t.instructions}
            {unsaved(instructionsKey(projectId))}
          </ListRow>
          <div className="flex items-center justify-between px-2 pt-4 pb-1">
            <h3 className="text-xs font-medium text-dp-text-2">{t.notes}</h3>
            <Button variant="ghost" size="xs" onClick={() => setShown({ kind: "newNote" })}>
              {t.newNote}
            </Button>
          </div>
          {notes.length === 0 && <p className="px-2 text-(length:--text-ui) text-dp-text-2">{t.noNotes}</p>}
          {notes.map((one) => (
            <ListRow key={one.name} on={shown.kind === "note" && shown.name === one.name} title={one.name} onClick={() => openNote(one.name)}>
              <span className="truncate">{one.name}</span>
              {unsaved(noteKey(projectId, one.name))}
            </ListRow>
          ))}
          <h3 className="px-2 pt-4 pb-1 text-xs font-medium text-dp-text-2">{t.skills}</h3>
          {skills.length === 0 && <p className="px-2 text-(length:--text-ui) text-dp-text-2">{t.noSkills}</p>}
          {skills.map(({ source, name }) => (
            <ListRow key={`${source}:${name}`} on={shown.kind === "skill" && shown.source === source && shown.name === name} title={`${SKILL_FOLDERS[source]}/${name}`} onClick={() => setShown({ kind: "skill", source, name })}>
              <span className="truncate">{name}</span>
              <span className="ml-auto shrink-0 truncate font-mono text-xs text-dp-text-3">{SKILL_FOLDERS[source].split("/")[0]}</span>
            </ListRow>
          ))}
        </div>
      }
    >
      {shown.kind === "learned" && (
        <>
          <PaneHead>
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t.find} aria-label={t.find} className="h-7 max-w-sm" />
            <span className="ml-auto truncate text-xs text-dp-text-2">{t.agentsRead}</span>
          </PaneHead>
          {found.length === 0 ? (
            <PaneNote>{t.noLearned}</PaneNote>
          ) : (
            <ul className="min-h-0 flex-1 overflow-y-auto px-6 py-2 select-text">
              {found.map((fact) => (
                <FactRow key={fact.name} projectId={projectId} fact={fact} onChanged={memory.again} />
              ))}
            </ul>
          )}
        </>
      )}
      {shown.kind === "instructions" && (
        <TextPane
          key="instructions"
          draftKey={instructionsKey(projectId)}
          file="instructions"
          title={t.instructions}
          io={instructionsIo(projectId)}
          text={instructions}
          none={t.noInstructions}
          notes={notes}
          onOpen={openNote}
          onChanged={memory.again}
        />
      )}
      {shown.kind === "note" &&
        (note || drafts.has(noteKey(projectId, shown.name)) ? (
          <TextPane
            key={`note:${shown.name}`}
            draftKey={noteKey(projectId, shown.name)}
            file={shown.name}
            title={shown.name}
            io={noteIo(projectId)}
            text={note?.text ?? ""}
            none=""
            notes={notes}
            onOpen={openNote}
            onChanged={memory.again}
            remove={note && (() => removeNote(projectId, note.name, note.version))}
          />
        ) : (
          <PaneNote>{t.noNotes}</PaneNote>
        ))}
      {shown.kind === "newNote" && (
        <NewNote
          projectId={projectId}
          onMade={(name) => {
            memory.again();
            openNote(name);
          }}
        />
      )}
      {shown.kind === "skill" && (
        <SkillPane
          key={`${shown.source}:${shown.name}`}
          projectId={projectId}
          source={shown.source}
          name={shown.name}
          onChanged={memory.again}
        />
      )}
    </Page>
  );
}

const instructionsKey = (projectId: string) => `instructions:${projectId}`;
const noteKey = (projectId: string, name: string) => `note:${projectId}:${name}`;

const instructionsIo = (projectId: string): StudioIo => ({
  read: async () => (await memoryInstructions(projectId)) ?? { text: "", version: null },
  version: () => memoryInstructionsVersion(projectId),
  write: (_, text, expected) => saveInstructions(projectId, text, expected),
});
const noteIo = (projectId: string): StudioIo => ({
  read: (name) => notesRead(projectId, name),
  version: (name) => notesVersion(projectId, name),
  write: (name, text, expected) => saveNote(projectId, name, text, expected),
});

interface TextPaneProps {
  draftKey: string;
  file: string;
  title: string;
  io: StudioIo;
  /** As it was last read, to be shown. */
  text: string;
  none: string;
  notes: readonly Note[];
  onOpen: (name: string) => void;
  onChanged: () => void;
  remove?: () => Promise<{ status: string }>;
}

/** A text's name, with who else reads it: what is written there is told to agents. */
const Read = ({ title }: { title: string }) => (
  <>
    {title}
    <span className="ml-3 text-xs text-dp-text-2">{followerMessages.memory.agentsRead}</span>
  </>
);

/** A Markdown text of the project's: read as a page, changed in a field. */
function TextPane({ draftKey, file, title, io, text, none, notes, onOpen, onChanged, remove }: TextPaneProps) {
  const t = followerMessages.edit;
  const [session, setSession] = useState<FileSession | null>(() => (hasDraft(draftKey) ? draftOf(draftKey, file, io) : null));
  const [asking, setAsking] = useState<"leave" | "delete" | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const leave = () => {
    dropDraft(draftKey);
    setSession(null);
    setAsking(null);
    onChanged();
  };
  const goes = async () => {
    setAsking(null);
    try {
      const outcome = await remove!();
      setFailed(outcome.status === "conflict" ? t.movedOn : null);
    } catch (error) {
      setFailed(errorDetail(error) || t.notDeleted);
    }
    onChanged();
  };
  if (session)
    return (
      <>
        <Editor session={session} title={<Read title={title} />} label={title} onDrop={leave} onDone={() => (hasDraft(draftKey) ? setAsking("leave") : leave())} />
        {asking === "leave" && <LeaveDraft name={title} onYes={leave} onNo={() => setAsking(null)} />}
      </>
    );
  return (
    <>
      <PaneHead>
        <span className="min-w-0 truncate">
          <Read title={title} />
        </span>
        <span className="ml-auto flex shrink-0 gap-1">
          {remove && (
            <Button variant="ghost" size="sm" onClick={() => setAsking("delete")}>
              {t.delete}
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => setSession(draftOf(draftKey, file, io))}>
            {followerMessages.code.edit}
          </Button>
        </span>
      </PaneHead>
      {failed && <InlineProblem place="band" title={t.notDeleted} error={failed} />}
      {text.trim() || !none ? <NoteReader text={text} notes={notes} onOpen={onOpen} onCreate={() => undefined} /> : <PaneNote>{none}</PaneNote>}
      {asking === "delete" && <AskFirst title={followerMessages.memory.deleteNote(title)} body={followerMessages.memory.undoOnPc} yes={t.delete} onYes={() => void goes()} onNo={() => setAsking(null)} />}
    </>
  );
}

function NewNote({ projectId, onMade }: { projectId: string; onMade: (name: string) => void }) {
  const t = followerMessages.memory;
  const [name, setName] = useState("");
  const [why, setWhy] = useState<string | null>(null);
  const [going, setGoing] = useState(false);
  const make = async () => {
    const wanted = name.trim();
    if (!isNoteName(wanted)) return setWhy(t.badName);
    setGoing(true);
    try {
      const made = await saveNote(projectId, wanted, "", null);
      if (made.status === "saved") return onMade(wanted);
      setWhy(t.taken);
    } catch (error) {
      setWhy(errorDetail(error) || followerMessages.edit.failed);
    }
    setGoing(false);
  };
  return (
    <form
      className="mx-auto flex w-full max-w-md flex-col gap-2 p-6"
      onSubmit={(event) => {
        event.preventDefault();
        void make();
      }}
    >
      <Input autoFocus aria-label={t.noteName} placeholder={t.noteName} aria-invalid={why !== null} value={name} onChange={(event) => (setName(event.target.value), setWhy(null))} />
      {why && (
        <p role="alert" className="text-(length:--text-ui) text-dp-danger">
          {why}
        </p>
      )}
      <AccentButton type="submit" size="sm" disabled={going || !name.trim()} className="self-end">
        {t.newNote}
      </AccentButton>
    </form>
  );
}

/** A fact, corrected in place. Its words typed here stay when the PC's moved, over what the PC has now. */
function FactRow({ projectId, fact, onChanged }: { projectId: string; fact: Fact; onChanged: () => void }) {
  const t = followerMessages.memory;
  const e = followerMessages.edit;
  /** The version the words were typed over: another one there now is somebody's change. */
  const [draft, setDraft] = useState<{ about: string; text: string; version: string } | null>(null);
  const [going, setGoing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const run = async (work: () => Promise<{ status: string }>, failed: string) => {
    setGoing(true);
    setWhy(null);
    try {
      const { status } = await work();
      if (status === "conflict") setWhy(e.movedOn);
      else setDraft(null);
    } catch (error) {
      setWhy(errorDetail(error) || failed);
    }
    setGoing(false);
    onChanged();
  };
  const meta = [fact.about, fact.by && t.by(fact.by), fact.at.slice(0, 10)].filter(Boolean).join(" · ");
  const words = (
    <>
      <p className="text-(length:--text-ui) leading-5 break-words">
        <FactText text={fact.text} />
      </p>
      <p className="mt-1 text-xs text-dp-text-3">{meta}</p>
    </>
  );
  const problem = why && (
    <p role="alert" className="mt-1 text-(length:--text-ui) text-dp-danger">
      {why}
    </p>
  );
  if (!draft)
    return (
      <li data-fact={fact.name} className="mx-auto flex max-w-3xl items-start gap-3 border-b border-dp-line py-3 last:border-0">
        <div className="min-w-0 flex-1">
          {words}
          {problem}
        </div>
        <Button variant="ghost" size="xs" disabled={going} onClick={() => setDraft({ about: fact.about, text: fact.text, version: fact.version })}>
          {followerMessages.code.edit}
        </Button>
        <Button variant="ghost" size="xs" disabled={going} onClick={() => setAsking(true)}>
          {e.delete}
        </Button>
        {asking && (
          <AskFirst
            title={t.deleteFact}
            body={t.undoOnPc}
            yes={e.delete}
            onNo={() => setAsking(false)}
            onYes={() => {
              setAsking(false);
              void run(() => removeFact(projectId, fact.name, fact.version), e.notDeleted);
            }}
          />
        )}
      </li>
    );
  const moved = draft.version !== fact.version;
  const length = [...draft.text.trim()].length;
  return (
    <li data-fact={fact.name} className="mx-auto flex max-w-3xl flex-col gap-2 border-b border-dp-line py-3 last:border-0">
      <Textarea autoFocus aria-label={t.editText} value={draft.text} onChange={(event) => setDraft({ ...draft, text: event.target.value })} className="leading-5" />
      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label={t.editAbout} maxLength={MAX_ABOUT_CHARS} value={draft.about} onChange={(event) => setDraft({ ...draft, about: event.target.value })} className="h-7 w-48" />
        <span className="font-mono text-xs text-dp-text-3 tabular-nums">
          {length} / {MAX_FACT_CHARS}
        </span>
        <span className="ml-auto flex gap-2">
          <Button variant="ghost" size="sm" onClick={() => (setDraft(null), setWhy(null))}>
            {moved ? e.take : e.cancel}
          </Button>
          {/* Over what the PC has now, once it is shown under the words typed. */}
          <AccentButton size="sm" disabled={going || length === 0 || length > MAX_FACT_CHARS} onClick={() => void run(() => saveFact(projectId, fact.name, draft.about.trim() || fact.about, draft.text.trim(), fact.version), e.failed)}>
            {moved ? e.overwrite : e.save}
          </AccentButton>
        </span>
      </div>
      {moved ? (
        <div data-moved>
          <p role="alert" className="text-(length:--text-ui) text-dp-wait">
            {e.changed}
          </p>
          <p className="mt-2 mb-1 text-xs font-medium text-dp-text-2">{e.onPc}</p>
          {words}
        </div>
      ) : (
        problem
      )}
    </li>
  );
}
