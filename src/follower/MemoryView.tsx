import { useState } from "react";
import { InlineProblem } from "@/components/InlineProblem";
import { Input } from "@/components/ui/input";
import { FactText } from "@/memory/FactText";
import { memoryInstructions, memoryLearned } from "@/memory/ipc";
import { notesAll } from "@/notes/ipc";
import { NoteReader } from "@/notes/NoteReader";
import { followerMessages } from "./messages";
import { ListRow, Page, PaneHead, PaneNote } from "./Page";
import { useRead } from "./useRead";

const EVERY_MS = 15_000;
type Shown = { kind: "learned" } | { kind: "instructions" } | { kind: "note"; name: string };

/** The project's memory, to read: the person's instructions, what agents learned, and its notes. */
export function MemoryView({ projectId }: { projectId: string }) {
  const t = followerMessages.memory;
  const [shown, setShown] = useState<Shown>({ kind: "learned" });
  const [query, setQuery] = useState("");
  const memory = useRead(
    `memory:${projectId}`,
    async () => {
      const [instructions, learned, notes] = await Promise.all([memoryInstructions(projectId), memoryLearned(projectId), notesAll(projectId)]);
      return { instructions: instructions?.text ?? "", facts: learned.facts, notes: notes.notes };
    },
    EVERY_MS,
  );
  if (memory.state !== "ready")
    return (
      <Page listLabel={followerMessages.pages.memory} list={null}>
        {memory.state === "error" ? <InlineProblem place="pane" title={t.failed} error={memory.error} action={{ label: followerMessages.states.retry, onClick: memory.again }} /> : <PaneNote>{followerMessages.loading}</PaneNote>}
      </Page>
    );
  const { instructions, facts, notes } = memory.value;
  const wanted = query.trim().toLowerCase();
  const found = wanted ? facts.filter((fact) => `${fact.about} ${fact.by} ${fact.text}`.toLowerCase().includes(wanted)) : facts;
  const note = shown.kind === "note" ? notes.find((one) => one.name === shown.name) : undefined;
  const openNote = (name: string) => setShown({ kind: "note", name });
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
          </ListRow>
          <h3 className="px-2 pt-4 pb-1 text-xs font-medium text-dp-text-2">{t.notes}</h3>
          {notes.length === 0 && <p className="px-2 text-(length:--text-ui) text-dp-text-2">{t.noNotes}</p>}
          {notes.map((one) => (
            <ListRow key={one.name} on={shown.kind === "note" && shown.name === one.name} title={one.name} onClick={() => openNote(one.name)}>
              <span className="truncate">{one.name}</span>
            </ListRow>
          ))}
        </div>
      }
    >
      {shown.kind === "learned" && (
        <>
          <PaneHead>
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t.find} aria-label={t.find} className="h-7 max-w-sm" />
          </PaneHead>
          {found.length === 0 ? (
            <PaneNote>{t.noLearned}</PaneNote>
          ) : (
            <ul className="min-h-0 flex-1 overflow-y-auto px-6 py-2 select-text">
              {found.map((fact) => (
                <li key={fact.name} className="mx-auto max-w-3xl border-b border-dp-line py-3 last:border-0">
                  <p className="text-(length:--text-ui) leading-5 break-words">
                    <FactText text={fact.text} />
                  </p>
                  <p className="mt-1 text-xs text-dp-text-3">{[fact.about, fact.by && t.by(fact.by), fact.at.slice(0, 10)].filter(Boolean).join(" · ")}</p>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {shown.kind === "instructions" && (instructions.trim() ? <NoteReader text={instructions} notes={notes} onOpen={openNote} onCreate={() => undefined} /> : <PaneNote>{t.noInstructions}</PaneNote>)}
      {shown.kind === "note" && (note ? <NoteReader text={note.text} notes={notes} onOpen={openNote} onCreate={() => undefined} /> : <PaneNote>{t.noNotes}</PaneNote>)}
    </Page>
  );
}
