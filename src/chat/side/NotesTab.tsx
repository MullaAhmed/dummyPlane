import { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { ICONS } from "@/commands/icons";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { MAX_NOTE_TEXT } from "@/nodes/types";
import { noteMessages } from "@/nodes/note/messages";
import { addNote, deleteNote } from "@/nodes/note/notes";
import { IconButton } from "@/shell/buttons";
import { nodeNameOf, nodesStore, useNodes } from "@/store/nodes";
import { useWorkspaces } from "@/store/workspaces";
import { notesAround, useAround, type NoteAround } from "./around";
import { chatSideMessages } from "./messages";

/** The chat's quick notes: those that stand beside its card, written in as they are there (`@/nodes/note/NoteNode`). */
export function NotesTab({ nodeId }: { nodeId: string }) {
  const t = useMessages(chatSideMessages).notes;
  const canvas = useMessages(noteMessages);
  const notes = useAround(notesAround, nodeId);
  const name = useNodes((s) => nodeNameOf(s.nodes[nodeId]) ?? "");
  // The one just added takes the keyboard.
  const [added, setAdded] = useState<string | null>(null);
  const add = () =>
    void addNote(nodeId, { focus: false })
      .then((id) => (id ? setAdded(id) : toastError(canvas.addFailed)))
      .catch((error: unknown) => toastError(canvas.addFailed, { error }));
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
      {notes.length === 0 ? (
        <EmptyState place="list">{t.none}</EmptyState>
      ) : (
        <ul className="flex flex-col gap-2">
          {notes.map((note) => (
            <Note key={note.id} note={note} title={note.agent ? t.byAgent(name) : t.yours} focus={note.id === added} />
          ))}
        </ul>
      )}
      <Button type="button" variant="ghost" size="sm" data-add-note="" className="shrink-0 justify-start gap-2 px-2 font-normal text-dp-text-2 hover:text-dp-text" onClick={add}>
        <Plus aria-hidden />
        {t.add}
      </Button>
    </div>
  );
}

function Note({ note: { id }, title, focus }: { note: NoteAround; title: string; focus: boolean }) {
  const t = useMessages(noteMessages);
  const text = useNodes((s) => {
    const record = s.nodes[id];
    return record?.kind === "note" ? record.payload.text : "";
  });
  // A note is deleted on the canvas on screen (its undo is the canvas's): one of another canvas, there.
  const field = useRef<HTMLTextAreaElement>(null);
  // It is drawn before its id is known to be the one just added: `autoFocus`, read as it is drawn, came too early.
  useEffect(() => {
    if (focus) field.current?.focus();
  }, [focus]);
  const here = useWorkspaces((s) => s.activeId) === nodesStore.getState().nodes[id]?.workspaceId;
  return (
    <li data-chat-note={id} className="flex flex-col rounded-lg border border-dp-line bg-dp-card">
      <span className="flex h-7 items-center gap-1 pr-0.5 pl-3 text-xs text-dp-text-2">
        <span className="min-w-0 truncate">{title}</span>
        {here && (
          <IconButton label={t.delete} className="ml-auto size-6" onClick={() => deleteNote(id)}>
            <ICONS.delete />
          </IconButton>
        )}
      </span>
      <textarea
        ref={field}
        aria-label={title}
        placeholder={t.placeholder}
        value={text}
        maxLength={MAX_NOTE_TEXT}
        rows={1}
        spellCheck
        onChange={(event) => nodesStore.getState().update(id, { text: event.target.value })}
        className="field-sizing-content max-h-72 min-h-12 w-full resize-none rounded-b-lg bg-transparent px-3 pt-0.5 pb-2 text-(length:--text-ui) leading-5 text-dp-text outline-none placeholder:text-dp-text-3 focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset"
      />
    </li>
  );
}
