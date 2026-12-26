import { useState } from "react";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { errorDetail } from "@/lib/errorToast";
import { NoteReader } from "@/notes/NoteReader";
import { AccentButton } from "@/shell/buttons";
import { readProjectSkill } from "@/skills/ipc";
import { MAX_SKILL_DESCRIPTION, SKILL_FOLDERS, type SkillSource } from "@/skills/types";
import { copySkill, removeSkill, restoreSkill, saveSkill } from "./changes";
import { AskFirst } from "./Editor";
import { followerMessages } from "./messages";
import { PaneHead, PaneNote } from "./Page";
import { useRead } from "./useRead";

const EVERY_MS = 15_000;

/**
 * A skill of the project: read whole, dummyPlane's own changed or deleted, another folder's copied to it. What a browser
 * writes waits for the person's approval at the PC before an agent gets it, as anything they did not write there does.
 */
export function SkillPane({ projectId, source, name, onChanged }: { projectId: string; source: SkillSource; name: string; onChanged: () => void }) {
  const t = followerMessages.memory;
  const e = followerMessages.edit;
  const skill = useRead(`skill:${projectId}:${source}:${name}`, () => readProjectSkill(projectId, source, name), EVERY_MS);
  const [draft, setDraft] = useState<{ description: string; body: string; version: string } | null>(null);
  const [going, setGoing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [kept, setKept] = useState<string | null>(null);
  const [said, setSaid] = useState<{ failed: boolean; words: string } | null>(null);
  const run = async (work: () => Promise<string | void>, failed: string) => {
    setGoing(true);
    setSaid(null);
    try {
      const words = await work();
      if (words) setSaid({ failed: false, words });
    } catch (error) {
      setSaid({ failed: true, words: errorDetail(error) || failed });
    }
    setGoing(false);
    skill.again();
    onChanged();
  };
  const line = said && (
    <p role={said.failed ? "alert" : "status"} className={said.failed ? "px-4 py-2 text-(length:--text-ui) text-dp-danger" : "px-4 py-2 text-(length:--text-ui) text-dp-text-2"}>
      {said.words}
    </p>
  );
  if (kept)
    return (
      <PaneNote>
        <p>{t.skillDeleted(name)}</p>
        <Button
          variant="outline"
          size="sm"
          disabled={going}
          className="mt-3"
          onClick={() =>
            void run(async () => {
              if ((await restoreSkill(projectId, name, kept)).status === "taken") return t.exists;
              setKept(null);
            }, e.failed)
          }
        >
          {t.undo}
        </Button>
        {line}
      </PaneNote>
    );
  if (skill.state === "loading") return <PaneNote>{followerMessages.loading}</PaneNote>;
  if (skill.state === "error") return <InlineProblem place="pane" title={t.failed} error={skill.error} action={{ label: followerMessages.states.retry, onClick: skill.again }} />;
  const now = skill.value;
  const own = source === "dummyplane";
  const moved = draft !== null && draft.version !== now.version;
  const save = () =>
    void run(async () => {
      const outcome = await saveSkill(projectId, { name, description: draft!.description, body: draft!.body }, now.version);
      if (outcome.status === "conflict") throw new Error(e.movedOn);
      setDraft(null);
      return t.skillWaits;
    }, e.failed);
  const read = (
    <>
      <p className="px-6 pt-4 text-(length:--text-ui) leading-5 text-dp-text-2">{now.description}</p>
      {now.files.length > 0 && <p className="px-6 pt-1 text-xs text-dp-text-3">{t.skillFiles(now.files.length)}</p>}
      <NoteReader text={now.body} notes={[]} onOpen={() => undefined} onCreate={() => undefined} />
    </>
  );
  return (
    <>
      <PaneHead>
        <span className="min-w-0 truncate font-mono text-xs text-dp-text-2">
          {SKILL_FOLDERS[source]}/{name}
        </span>
        <span className="ml-auto flex shrink-0 gap-1">
          {draft ? (
            <>
              <Button variant="ghost" size="sm" onClick={() => (setDraft(null), setSaid(null))}>
                {moved ? e.take : e.cancel}
              </Button>
              <AccentButton size="sm" disabled={going || !draft.description.trim()} onClick={save}>
                {moved ? e.overwrite : e.save}
              </AccentButton>
            </>
          ) : own ? (
            <>
              <Button variant="ghost" size="sm" disabled={going} onClick={() => setAsking(true)}>
                {e.delete}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setDraft({ description: now.description, body: now.body, version: now.version })}>
                {followerMessages.code.edit}
              </Button>
            </>
          ) : (
            <Button variant="ghost" size="sm" disabled={going} onClick={() => void run(async () => ((await copySkill(projectId, name, source, "dummyplane")).status === "exists" ? t.exists : t.copied), e.failed)}>
              {t.copyHere}
            </Button>
          )}
        </span>
      </PaneHead>
      {line}
      {draft ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
          {moved && (
            <p role="alert" className="text-(length:--text-ui) text-dp-wait">
              {e.changed}
            </p>
          )}
          <Input aria-label={t.whenToUse} placeholder={t.whenToUse} maxLength={MAX_SKILL_DESCRIPTION} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
          <Textarea autoFocus aria-label={t.body} spellCheck={false} value={draft.body} onChange={(event) => setDraft({ ...draft, body: event.target.value })} className="min-h-64 flex-1 resize-none leading-6" />
          {moved && (
            <section className="rounded-md border border-dp-line">
              <h4 className="px-6 pt-3 text-xs font-medium text-dp-text-2">{e.onPc}</h4>
              {read}
            </section>
          )}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">{read}</div>
      )}
      {asking && (
        <AskFirst
          title={t.deleteSkill(name)}
          body={t.undoHere}
          yes={e.delete}
          onNo={() => setAsking(false)}
          onYes={() => {
            setAsking(false);
            void run(async () => {
              const outcome = await removeSkill(projectId, name, now.version);
              if (outcome.status === "conflict") throw new Error(e.movedOn);
              setKept(outcome.kept);
            }, e.notDeleted);
          }}
        />
      )}
    </>
  );
}
