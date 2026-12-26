import { useEffect, useRef, useState } from "react";
import { Bot, FileText, Globe, LayoutDashboard, StickyNote, X } from "lucide-react";
import { useCanvas } from "@/canvas/canvasStore";
import { useMessages } from "@/i18n";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { MAX_NOTE_TEXT } from "@/nodes/types";
import { IconButton } from "@/shell/buttons";
import { STATUS_TEXT } from "@/nodes/terminal/StatusPill";
import { StatusDot } from "@/nodes/terminal/StatusDot";
import { subagentAbout, subagentType } from "@/nodes/subagent/title";
import { entryOfElement, subagentNodesStore } from "@/nodes/subagent/store";
import { noteMessages } from "@/nodes/note/messages";
import { GeneratedText } from "@/openui/GeneratedText";
import { nodeNameOf, useNodes } from "@/store/nodes";
import { useStore } from "zustand";
import { FileText as FileBody } from "../FileView";
import { makeEdit, newNoteStore, noticeEdit } from "../edits";
import { followerMessages } from "../messages";
import { useRoute } from "../route";
import { Card, Missing } from "./NodeCard";
import { Scroller } from "./Scroller";

const MARK = "size-4 shrink-0 text-dp-text-2";

/** What an agent showed (`show_output`), drawn as the window draws it. Its buttons send words to an agent: here they are off. */
export function OutputCard({ nodeId }: { nodeId: string }) {
  const record = useNodes((s) => s.nodes[nodeId]);
  const from = useNodes((s) => (record?.kind === "output" ? nodeNameOf(s.nodes[record.payload.source]) : ""));
  if (record?.kind !== "output") return <Missing text={followerMessages.canvas.missingNode} />;
  const { title, ui, zoom } = record.payload;
  return (
    <Card mark={<LayoutDashboard aria-hidden className={MARK} />} name={title || followerMessages.output} about={from}>
      <Scroller className="p-4">
        <div data-generated="" style={zoom && zoom !== 1 ? { zoom } : undefined}>
          <GeneratedText text={ui} title={title} />
        </div>
      </Scroller>
    </Card>
  );
}

export function NoteCard({ nodeId }: { nodeId: string }) {
  const t = useMessages(noteMessages);
  const text = useNodes((s) => {
    const record = s.nodes[nodeId];
    return record?.kind === "note" ? record.payload.text : null;
  });
  const hostId = useCanvas((s) => s.noteHosts[nodeId]);
  const host = useNodes((s) => (hostId ? nodeNameOf(s.nodes[hostId]) : ""));
  if (text === null) return <Missing text={followerMessages.canvas.missingNode} />;
  return (
    <Card
      mark={<StickyNote aria-hidden className="size-3.5 shrink-0 text-dp-text-2" />}
      name={host ? t.titleOf(host) : t.title}
      end={
        <IconButton
          label={t.delete}
          onClick={() => void makeEdit("noteGone", { nodeId, was: text }).then((done) => done && noticeEdit(followerMessages.edits.gone.note, done.id))}
        >
          <X />
        </IconButton>
      }
    >
      <NoteField key={nodeId} nodeId={nodeId} text={text} label={t.field(host)} placeholder={t.placeholder} />
    </Card>
  );
}

/** The words of a quick note. They go once the person leaves the field: over the words they saw there, never over newer ones. */
function NoteField({ nodeId, text, label, placeholder }: { nodeId: string; text: string; label: string; placeholder: string }) {
  const field = useRef<HTMLTextAreaElement>(null);
  /** What is written here and not taken yet, and the words it replaces. */
  const [draft, setDraft] = useState<{ text: string; was: string } | null>(null);
  const asked = useStore(newNoteStore, (s) => s.nodeId === nodeId);
  useEffect(() => {
    if (!asked) return;
    newNoteStore.setState({ nodeId: null });
    field.current?.focus();
  }, [asked]);
  useNativeKeyDown(field, (event) => {
    if (event.key === "Escape" && !event.isComposing) field.current?.blur();
  });
  useEffect(() => {
    const element = field.current;
    if (!element) return;
    const listener = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey && element.scrollHeight > element.clientHeight) event.stopPropagation();
    };
    element.addEventListener("wheel", listener);
    return () => element.removeEventListener("wheel", listener);
  }, []);
  const keep = async () => {
    if (!draft) return;
    if (draft.text === draft.was) return setDraft(null);
    const done = await makeEdit("noteText", { nodeId, text: draft.text, was: draft.was });
    // Refused: the words stay here, now over those the note has, so that leaving it again writes them.
    setDraft((now) => (done ? (now?.text === draft.text ? null : now && { ...now, was: draft.text }) : now && { ...now, was: latest.current }));
  };
  const latest = useRef(text);
  latest.current = text;
  return (
    <textarea
      ref={field}
      aria-label={label}
      placeholder={placeholder}
      value={draft?.text ?? text}
      maxLength={MAX_NOTE_TEXT}
      onChange={({ target }) => setDraft((now) => ({ text: target.value, was: now?.was ?? text }))}
      onBlur={() => void keep()}
      className="min-h-0 flex-1 resize-none bg-transparent px-3 py-2 text-(length:--text-ui) leading-5 text-dp-text outline-none placeholder:text-dp-text-3 focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset"
    />
  );
}

export function FileCard({ nodeId }: { nodeId: string }) {
  const projectId = useRoute((route) => route.projectId);
  const path = useNodes((s) => {
    const record = s.nodes[nodeId];
    return record?.kind === "file" ? record.payload.path : null;
  });
  if (!path || !projectId) return <Missing text={followerMessages.canvas.missingNode} />;
  return (
    <Card mark={<FileText aria-hidden className={MARK} />} name={path.split(/[\\/]/).pop() ?? path} about={path}>
      <Scroller>
        <FileBody projectId={projectId} path={path} />
      </Scroller>
    </Card>
  );
}

/** A sub-agent a session runs itself: what it was asked and what it said last. */
export function SubagentCard({ nodeId }: { nodeId: string }) {
  const t = followerMessages.sub;
  const entry = useStore(subagentNodesStore, (s) => entryOfElement(s.agents, nodeId));
  const done = entry?.state !== "running";
  return (
    <Card
      mark={<Bot aria-hidden className={MARK} />}
      name={entry ? subagentType(entry) : t.ended}
      about={entry ? subagentAbout(entry) : undefined}
      end={
        entry && (
          <span className={STATUS_TEXT}>
            <StatusDot state={done ? "done" : "working"} />
            {done ? t.done : t.working}
          </span>
        )
      }
    >
      <Scroller className="flex flex-col gap-1 px-3 py-2 font-mono text-xs leading-4.5">
        {!entry?.lines.length && <p className="text-dp-text-2">{entry ? t.waiting : t.ended}</p>}
        {entry?.lines.map((line, i) => (
          <p key={i} className={line.kind === "error" ? "break-words whitespace-pre-wrap text-dp-danger" : line.kind === "tool" || line.kind === "result" ? "break-words whitespace-pre-wrap text-dp-text-2" : "break-words whitespace-pre-wrap"}>
            {line.text}
          </p>
        ))}
      </Scroller>
    </Card>
  );
}

/** A page an agent has open in dummyPlane's own browser: it is on the PC's screen alone. */
export function BrowserCard({ nodeId }: { nodeId: string }) {
  const title = useNodes((s) => {
    const record = s.nodes[nodeId];
    return record?.kind === "browser" ? (record.payload.title ?? "") : "";
  });
  return (
    <Card mark={<Globe aria-hidden className={MARK} />} name={title || "Browser"}>
      <div className="grid min-h-0 flex-1 place-items-center p-6 text-center text-(length:--text-ui) leading-5 text-dp-text-2">{followerMessages.browserOnPc}</div>
    </Card>
  );
}
