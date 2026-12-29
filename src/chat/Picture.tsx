import { useEffect, useRef, useState, type ReactNode } from "react";
import { Image, MousePointerClick } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { Picked } from "@/engine/picked";
import type { SentFile } from "@/engine/sentMessages";
import { useMessages } from "@/i18n";
import { Hint } from "@/shell/buttons";
import { cn } from "@/lib/utils";
import { chatMessages } from "./messages";
import { knownImageUrl, sentImageUrl } from "./sentImageUrl";

/** A picture of a message, on its way or sent: the engine's id for it, or the field's until it has one. */
export type PictureFile = Pick<SentFile, "id" | "name"> & Partial<Pick<SentFile, "mimeType" | "pick">>;

/** Its URL; null while it is fetched. Asked for again when `online` comes: a field put back is drawn before the engine is there. */
function useImageUrl({ id, name, mimeType }: PictureFile, online: boolean): string | null | "failed" {
  const [got, setGot] = useState<{ id: string; url: string | "failed" } | null>(null);
  const known = knownImageUrl(id);
  useEffect(() => {
    if (known) return;
    let live = true;
    sentImageUrl({ id, name, mimeType }).then(
      (url) => live && setGot({ id, url }),
      () => live && setGot({ id, url: "failed" }),
    );
    return () => {
      live = false;
    };
  }, [known, id, name, mimeType, online]);
  // The same picture under the id the engine gives it once sent: what was drawn stays until the new one is here.
  const drawn = useRef<string | null>(null);
  const url = known ?? (got?.id === id ? got.url : null) ?? drawn.current;
  if (url !== "failed") drawn.current = url;
  return url;
}

function Large({ url, name, open, setOpen }: { url: string; name: string; open: boolean; setOpen: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent centred className="max-h-[90vh] w-auto max-w-[90vw] p-2">
        <DialogTitle className="sr-only">{name}</DialogTitle>
        <img src={url} alt={name} className="block max-h-[85vh] max-w-[88vw] object-contain" />
      </DialogContent>
    </Dialog>
  );
}

const FRAME = "h-20 overflow-hidden rounded-xl border border-dp-line";

/**
 * One picture of a message, small, the same in the field it is written in and once sent: its number, as the words name
 * it (`@/engine/imageRefs`), and a press opens it large. Its name while it loads, or when it cannot be shown.
 */
export function Picture({ file, number, online = true, className, children }: { file: PictureFile; number: number; online?: boolean; className?: string; children?: ReactNode }) {
  const t = useMessages(chatMessages).files;
  const url = useImageUrl(file, online);
  const [open, setOpen] = useState(false);
  const drawn = url !== null && url !== "failed";
  return (
    <div className="relative w-fit">
      {drawn ? (
        <Hint label={file.name}>
          <button type="button" data-chat-image="" aria-label={t.open(file.name)} onClick={() => setOpen(true)} className={cn(FRAME, "block cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70", className)}>
            <img src={url} alt={file.name} decoding="async" className={cn("block h-full w-auto max-w-40 min-w-16", file.pick ? "object-contain" : "object-cover")} />
          </button>
        </Hint>
      ) : (
        <div data-chat-image={url === null ? "loading" : "failed"} title={file.name} className={cn(FRAME, "flex w-28 items-center justify-center gap-1.5 bg-dp-card px-2 text-xs text-dp-text-2", className)}>
          <Image aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">{file.name}</span>
        </div>
      )}
      <span aria-hidden data-chat-image-number="" className="pointer-events-none absolute bottom-1 left-1 min-w-4.5 rounded-md bg-(--dp-sticky-ground) px-1 text-center text-xs leading-4.5 font-medium text-dp-text tabular-nums">
        {number}
      </span>
      {children}
      {drawn && open && <Large url={url} name={file.name} open setOpen={setOpen} />}
    </div>
  );
}

/** Under the picture of something picked in the browser: what it is. Its hint says where it is from. */
export function PickedName({ pick }: { pick: Picked }) {
  return (
    <Hint label={<span className="flex max-w-80 flex-col gap-0.5 break-words">{[pick.label, pick.pageUrl, pick.selector, [pick.component, pick.file && `${pick.file}${pick.line ? `:${pick.line}` : ""}`].filter(Boolean).join(" · ")].flatMap((line, i) => (line ? [<span key={i}>{line}</span>] : []))}</span>}>
      <span data-chat-picked="" tabIndex={0} className="mt-0.5 flex w-fit max-w-40 items-center gap-1 rounded-sm text-xs text-dp-text-2 outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70">
        <MousePointerClick aria-hidden className="size-3.5 shrink-0 text-dp-accent" />
        <span className="min-w-0 truncate">{pick.label}</span>
      </span>
    </Hint>
  );
}

/** How a reference reads, in the field and in what was sent: its words as they are, on a chip. */
export const REF_CHIP = "rounded-sm bg-dp-accent/15 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--dp-accent)_30%,transparent)] box-decoration-clone";

/** A reference in words that were sent: a press opens its picture. */
export function PictureRef({ file, text }: { file: PictureFile; text: string }) {
  const t = useMessages(chatMessages).files;
  const url = useImageUrl(file, true);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Hint label={file.name}>
        <button type="button" data-chat-ref="" aria-label={`${text} ${t.open(file.name)}`} onClick={() => setOpen(true)} className={cn(REF_CHIP, "inline cursor-pointer text-start outline-none hover:bg-dp-accent/25 focus-visible:ring-2 focus-visible:ring-dp-accent/70")}>
          {text}
        </button>
      </Hint>
      {open && url !== null && url !== "failed" && <Large url={url} name={file.name} open setOpen={setOpen} />}
    </>
  );
}
