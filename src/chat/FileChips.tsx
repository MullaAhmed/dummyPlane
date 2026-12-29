import { useState } from "react";
import { FileText, Loader2, Paperclip, RotateCw, TriangleAlert, X } from "lucide-react";
import { Figures } from "@/components/Figures";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { HintedButton } from "@/shell/buttons";
import type { Attachment } from "@/engine/attachments";
import type { SentFile } from "@/engine/sentMessages";
import type { NamedFile } from "@/engine/together/attached";
import { chatMessages } from "./messages";
import { PickedName, Picture } from "./Picture";
import type { ChatActions } from "./shown";

const CHIP = "flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-md border border-dp-line bg-dp-card pl-2 text-xs text-dp-text";
/** A button over a picture: on the ground's own colour, whatever the picture shows. */
const OVER = "bg-(--dp-sticky-ground) text-dp-text hover:bg-(--dp-sticky-ground)";

interface Does {
  remove: ChatActions["removeFile"];
  retry: ChatActions["retryFile"];
}

/** A picture of the message being written: as it will stand once sent, with how far it is and what can be done with it. */
function WrittenPicture({ file: { id, name: fileName, pick, state }, number, online, remove, retry }: { file: Attachment; number: number; online: boolean } & Does) {
  const t = useMessages(chatMessages).files;
  const name = pick?.label ?? fileName;
  return (
    <li data-chat-file={state.status}>
      <Picture file={{ id: state.status === "ready" ? state.uploadedId : id, name: fileName, pick }} number={number} online={online} className={state.status === "failed" ? "border-dp-danger" : undefined}>
        {state.status === "uploading" && (
          <span className="pointer-events-none absolute right-1 bottom-1 flex items-center gap-1 rounded-md bg-(--dp-sticky-ground) px-1 text-xs leading-4.5 text-dp-text">
            <Loader2 aria-hidden className="size-3 dp-turning" />
            <Figures text={t.share(Math.floor(state.progress * 100))} />
          </span>
        )}
        <span className="absolute top-1 right-1 flex gap-1">
          {state.status === "failed" && !state.final && (
            <HintedButton size="icon-xs" variant="ghost" aria-label={t.retry(name)} hint={t.retry(name)} hintSide="top" className={OVER} onClick={() => retry(id)}>
              <RotateCw />
            </HintedButton>
          )}
          <HintedButton size="icon-xs" variant="ghost" aria-label={t.remove(name)} hint={t.remove(name)} hintSide="top" className={OVER} onClick={() => remove(id)}>
            <X />
          </HintedButton>
        </span>
      </Picture>
      {pick && <PickedName pick={pick} />}
      {state.status === "failed" && (
        <p role="alert" className="mt-0.5 max-w-40 text-xs text-dp-danger">
          {state.reason}
        </p>
      )}
    </li>
  );
}

/** What goes with the message being written, in the order and the look it has once sent (`SentFiles`): pictures, then files. */
export function FileChips({ files, online, remove, retry }: { files: readonly Attachment[]; online: boolean } & Does) {
  const t = useMessages(chatMessages).files;
  if (files.length === 0) return null;
  const pictures = files.filter((file) => file.image);
  const others = files.filter((file) => !file.image);
  return (
    <div role="group" aria-label={t.label} className="flex max-h-[min(12rem,max(2.5rem,35cqh))] flex-col gap-1.5 overflow-y-auto px-2 pt-2">
      {pictures.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {pictures.map((file, i) => (
            <WrittenPicture key={file.id} file={file} number={i + 1} online={online} remove={remove} retry={retry} />
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {others.map(({ id, name, state }) => (
            <li key={id} data-chat-file={state.status} className={cn(CHIP, state.status === "failed" && "border-dp-danger")}>
              {state.status === "uploading" ? (
                <Loader2 aria-hidden className="size-3.5 shrink-0 text-dp-text-2 dp-turning" />
              ) : state.status === "failed" ? (
                <TriangleAlert aria-hidden className="size-3.5 shrink-0 text-dp-danger" />
              ) : (
                <FileText aria-hidden className="size-3.5 shrink-0 text-dp-text-2" />
              )}
              <span title={name} className="max-w-40 min-w-0 truncate">
                {name}
              </span>
              {state.status === "uploading" && (
                <span className="shrink-0 text-dp-text-2">
                  <Figures text={t.share(Math.floor(state.progress * 100))} />
                </span>
              )}
              {state.status === "failed" && (
                <span role="alert" title={state.reason} className="max-w-52 min-w-0 truncate text-dp-danger">
                  {state.reason}
                </span>
              )}
              <span className="flex shrink-0">
                {state.status === "failed" && !state.final && (
                  <HintedButton size="icon-xs" variant="ghost" aria-label={t.retry(name)} hint={t.retry(name)} hintSide="top" className="text-dp-text-2" onClick={() => retry(id)}>
                    <RotateCw />
                  </HintedButton>
                )}
                <HintedButton size="icon-xs" variant="ghost" aria-label={t.remove(name)} hint={t.remove(name)} hintSide="top" className="text-dp-text-2" onClick={() => remove(id)}>
                  <X />
                </HintedButton>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Files a saved conversation only names (`@/engine/together/attached`): their names, quiet; a press shows the line itself. */
export function NamedFiles({ files }: { files: readonly NamedFile[] | undefined }) {
  const t = useMessages(chatMessages).files;
  const [open, setOpen] = useState<number | null>(null);
  if (!files?.length) return null;
  return (
    <div role="group" aria-label={t.label} className="flex max-w-[80%] flex-col items-end gap-1">
      <ul className="flex max-w-full flex-wrap justify-end gap-1.5">
        {files.map(({ name }, i) => (
          <li key={i} className="max-w-full min-w-0">
            <button type="button" data-named-file="" aria-expanded={open === i} aria-label={t.line(name)} onClick={() => setOpen(open === i ? null : i)} className={cn(CHIP, "cursor-pointer pr-2 text-dp-text-2 outline-none hover:text-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent/70")}>
              <Paperclip aria-hidden className="size-3.5 shrink-0" />
              <span className="max-w-52 min-w-0 truncate">{name}</span>
            </button>
          </li>
        ))}
      </ul>
      {open !== null && files[open] && <p className="max-w-full font-mono text-xs break-all text-dp-text-2 select-text">{files[open].line}</p>}
    </div>
  );
}

/** A message's pictures among what it went with, in the order its words count them. */
export const picturesOf = (files: readonly SentFile[] | undefined) => files?.filter((file) => file.type === "image") ?? [];

/** What a sent message went with, above its words, as the field showed it: each picture as itself, any other file by its name. */
export function SentFiles({ files }: { files: readonly SentFile[] | undefined }) {
  const t = useMessages(chatMessages).files;
  if (!files?.length) return null;
  const pictures = picturesOf(files);
  const others = files.filter((file) => file.type !== "image");
  return (
    <div role="group" aria-label={t.label} className="flex max-w-[80%] flex-col items-end gap-1.5">
      {pictures.length > 0 && (
        <ul className="flex flex-wrap justify-end gap-1.5">
          {/* By place, not by id: the engine gives a file a new id as it takes the message, and the picture must not blink. */}
          {pictures.map((file, i) => (
            <li key={`${i} ${file.name}`}>
              <Picture file={file} number={i + 1} />
              {file.pick && <PickedName pick={file.pick} />}
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <ul className="flex max-w-full flex-wrap justify-end gap-1.5">
          {others.map(({ id, name }) => (
            <li key={id} className={cn(CHIP, "pr-2")}>
              <FileText aria-hidden className="size-3.5 shrink-0 text-dp-text-2" />
              <span title={name} className="max-w-52 min-w-0 truncate">
                {name}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
