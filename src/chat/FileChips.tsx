import { FileText, Image, Loader2, RotateCw, TriangleAlert, X } from "lucide-react";
import { Figures } from "@/components/Figures";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { HintedButton } from "@/shell/buttons";
import type { Attachment } from "@/engine/attachments";
import type { SentFile } from "@/engine/sentMessages";
import { chatMessages } from "./messages";
import type { ChatActions } from "./shown";

const CHIP = "flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-md border border-dp-line bg-dp-card pl-2 text-xs text-dp-text";

/** The files that go with the message being written: each on its way up, up, or failed with its reason. */
export function FileChips({ files, remove, retry }: { files: readonly Attachment[]; remove: ChatActions["removeFile"]; retry: ChatActions["retryFile"] }) {
  const t = useMessages(chatMessages).files;
  if (files.length === 0) return null;
  return (
    <ul aria-label={t.label} className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto px-2 pt-2">
      {files.map(({ id, name, state }) => (
        <li key={id} data-chat-file={state.status} className={cn(CHIP, state.status === "failed" && "border-dp-danger")}>
          {state.status === "uploading" ? (
            <Loader2 aria-hidden className="size-3.5 shrink-0 text-dp-text-2 motion-safe:animate-spin" />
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
            {state.status === "failed" && (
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
  );
}

/** The files a sent message went with, by name, in its card. */
export function SentFiles({ files, className }: { files: readonly SentFile[]; className?: string }) {
  const t = useMessages(chatMessages).files;
  return (
    <ul aria-label={t.label} className={cn("flex flex-wrap gap-1.5", className)}>
      {files.map(({ id, name, type }) => {
        const Icon = type === "image" ? Image : FileText;
        return (
          <li key={id} className={cn(CHIP, "pr-2")}>
            <Icon aria-hidden className="size-3.5 shrink-0 text-dp-text-2" />
            <span title={name} className="max-w-52 min-w-0 truncate">
              {name}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
