import { memo, useEffect, useRef, useState } from "react";
import { ArrowUpToLine, Bot, Info, Paperclip, Pencil, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { readyToSend } from "@/engine/attachments";
import { attachFile, beginEdit, editOf, endEdit, filesToSend, isPicture, removeEditFile, retryFile } from "@/engine/chatFiles";
import { chatStore, useChatDraft, useChatFiles } from "@/engine/chatStore";
import type { QueuedMessage } from "@/engine/reducer";
import type { SentFile } from "@/engine/sentMessages";
import { imageRef, piecesOf } from "@/engine/imageRefs";
import { senderOf } from "@/engine/together/sender";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { HintedButton } from "@/shell/buttons";
import { FileChips, picturesOf } from "./FileChips";
import { chatMessages } from "./messages";
import { PictureRef } from "./Picture";
import { RefText, useRefs } from "./RefText";
import { useSenderWords } from "./SenderRow";
import type { ChatActions } from "./shown";

const NO_FILES: readonly SentFile[] = [];

/**
 * What was sent and waits its turn, out of the conversation until the agent takes it up, so it is never read as
 * answered. Each can be changed, taken out, put first, or handed to the agent now (`steers`: something works).
 */
export const QueueList = memo(function QueueList({ queued, steers, queue }: { queued: readonly QueuedMessage[]; steers: boolean; queue: ChatActions["queue"] }) {
  const t = useMessages(chatMessages).queue;
  const [editing, setEditing] = useState<{ runId: string; own: readonly SentFile[] } | null>(null);
  // Gone from the queue meanwhile (the agent took it up), or the card gone: what was attached for the change goes too.
  const here = editing !== null && queued.some((message) => message.runId === editing.runId) ? editing : null;
  useEffect(() => (here ? () => endEdit(here.runId, here.own, false) : undefined), [here]);
  const edit = ({ runId, text, files = NO_FILES }: QueuedMessage) => {
    beginEdit(runId, text, files);
    setEditing({ runId, own: files });
  };
  if (queued.length === 0) return null;
  const held = queued.some((message) => message.held);
  return (
    <div data-chat-queue={held ? "held" : "next"} className="min-w-0 shrink-0 rounded-lg border border-dp-line bg-dp-card">
      {held && (
        <div className="flex min-h-9 items-center gap-2 border-b border-dp-line py-1 pr-1.5 pl-3 text-xs text-dp-text-2">
          <span className="min-w-0 truncate">{t.held}</span>
          <Button type="button" size="xs" variant="outline" className="ml-auto" onClick={() => void queue.resume()}>
            {t.resume}
          </Button>
        </div>
      )}
      <ul aria-label={t.label} className={cn("flex flex-col divide-y divide-dp-line overflow-y-auto", here ? "max-h-72" : "max-h-40")}>
        {queued.map((message, i) =>
          here?.runId === message.runId ? (
            <EditLine
              key={message.messageId}
              message={message}
              own={here.own}
              save={(text, files) => (files ? queue.edit(message.runId, text, files) : queue.edit(message.runId, text))}
              done={(saved) => {
                if (saved) endEdit(message.runId, here.own, true);
                setEditing(null);
              }}
            />
          ) : (
            <li key={message.messageId} className="flex min-h-9 min-w-0 items-center gap-2 py-1 pr-1.5 pl-3 text-xs">
              <span className="w-7 shrink-0 text-dp-text-2">{i === 0 ? t.next : t.then}</span>
              <QueuedWords message={message} />
              <span className="flex shrink-0 items-center">
                {steers && !message.held && (
                  <HintedButton size="xs" variant="ghost" hint={t.steerHint} hintSide="top" onClick={() => void queue.steer(message.runId)}>
                    {t.steer}
                  </HintedButton>
                )}
                {i > 0 && (
                  <HintedButton size="icon-xs" variant="ghost" aria-label={t.first} hint={t.first} hintSide="top" className="text-dp-text-2" onClick={() => void queue.move(message.runId, queued[0].runId)}>
                    <ArrowUpToLine />
                  </HintedButton>
                )}
                <HintedButton size="icon-xs" variant="ghost" aria-label={t.edit} hint={t.edit} hintSide="top" className="text-dp-text-2" onClick={() => edit(message)}>
                  <Pencil />
                </HintedButton>
                <HintedButton size="icon-xs" variant="ghost" aria-label={t.remove} hint={t.remove} hintSide="top" className="text-dp-text-2" onClick={() => void queue.remove(message.runId)}>
                  <X />
                </HintedButton>
              </span>
            </li>
          ),
        )}
      </ul>
    </div>
  );
});

/** What waits, under the name of the agent that sent it when it is not the person's. */
function QueuedWords({ message }: { message: QueuedMessage }) {
  const words = useSenderWords();
  const sender = senderOf(message);
  const pictures = picturesOf(message.files);
  // What its words do not name is said after them: a message may be its files alone.
  const named = new Set(piecesOf(message.text, pictures.length).map((piece) => piece.image));
  const unnamed = pictures.flatMap((file, i) => (named.has(i + 1) ? [] : [{ file, ref: imageRef(i + 1) }]));
  const others = message.files?.filter((file) => file.type !== "image") ?? [];
  return (
    <span title={message.text} className="flex min-w-0 flex-1 items-center gap-1.5">
      {sender?.from === "agent" && (
        <span className="flex max-w-[45%] shrink-0 items-center gap-1 text-dp-text-2">
          <Bot aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate font-medium">{sender.name}</span>
          <span className="sr-only">{words(sender)}</span>
        </span>
      )}
      {sender?.from === "app" && <Info role="img" aria-label={words(sender)} className="size-3 shrink-0 text-dp-text-3" />}
      <span className={cn("min-w-0 truncate", sender ? "text-dp-text-2" : "text-dp-text")}>{sender?.text ?? <RefText text={message.text} pictures={pictures} />}</span>
      {unnamed.map(({ file, ref }) => (
        <span key={file.id} className="shrink-0">
          <PictureRef file={file} text={ref} />
        </span>
      ))}
      {others.length > 0 && <span className="max-w-32 min-w-0 truncate text-dp-text-2">{others.map((file) => file.name).join(", ")}</span>}
    </span>
  );
}

/**
 * A waiting message being changed, in its place: its words and what it goes with, pictures pasted as in the field. Not
 * taken by the engine, all of it stays here to be saved again.
 */
function EditLine({ message, own, save, done }: { message: QueuedMessage; own: readonly SentFile[]; save: (text: string, files?: readonly SentFile[]) => Promise<boolean>; done: (saved: boolean) => void }) {
  const { queue: t, files: f } = useMessages(chatMessages);
  const at = editOf(message.runId);
  const text = useChatDraft(at);
  const files = useChatFiles(at);
  const setText = (words: string) => chatStore.getState().setDraft(at, words);
  const picker = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const addRefs = useRefs(field, files.filter((file) => file.image).length, setText);
  const attach = (added: readonly File[]) => {
    addRefs(added.filter(isPicture).length);
    added.forEach((file) => attachFile(at, file));
  };
  const sent = readyToSend(files);
  const waitsFor = "waitsFor" in sent ? f[sent.waitsFor] : null;
  const ready = !saving && waitsFor === null && (text.trim() !== "" || files.length > 0);
  const keep = () => {
    const now = filesToSend(at);
    if (!ready || !now) return;
    const same = now.length === own.length && now.every((file, i) => file.id === own[i].id);
    if (text === message.text && same) return done(false);
    setSaving(true);
    void save(text, same ? undefined : now).then(
      (taken) => (taken ? done(true) : setSaving(false)),
      () => setSaving(false),
    );
  };
  useNativeKeyDown(field, (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape") done(false);
    else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      keep();
    }
  });
  return (
    <li className="flex flex-col gap-1.5 p-2">
      <FileChips files={files} online remove={(id) => (removeEditFile(message.runId, id, own), field.current?.focus())} retry={(id) => retryFile(at, id)} />
      <Textarea
        ref={field}
        autoFocus
        value={text}
        aria-label={t.editing}
        className="max-h-28 min-h-8 resize-none py-1.5"
        onChange={(event) => setText(event.target.value)}
        onPaste={(event) => {
          // As in the message field: a picture is attached, and is not the canvas's to paste.
          const pasted = [...event.clipboardData.files];
          if (pasted.length === 0) return;
          event.preventDefault();
          event.stopPropagation();
          attach(pasted);
        }}
      />
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          attach([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
      />
      <div className="flex gap-1.5">
        <Button type="button" size="xs" disabled={!ready} title={waitsFor ?? undefined} onClick={keep}>
          {t.save}
        </Button>
        <Button type="button" size="xs" variant="ghost" onClick={() => done(false)}>
          {t.cancel}
        </Button>
        <HintedButton size="icon-xs" variant="ghost" aria-label={f.add} hint={f.add} hintSide="top" className="ml-auto text-dp-text-2" onClick={() => picker.current?.click()}>
          <Paperclip />
        </HintedButton>
      </div>
    </li>
  );
}
