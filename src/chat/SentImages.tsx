import { useEffect, useState } from "react";
import { Image } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { SentFile } from "@/engine/sentMessages";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { chatMessages } from "./messages";
import { sentImageUrl } from "./sentImageUrl";

function useImageUrl(file: SentFile): string | null | "failed" {
  const [url, setUrl] = useState<string | null | "failed">(null);
  useEffect(() => {
    let live = true;
    sentImageUrl(file).then(
      (got) => live && setUrl(got),
      () => live && setUrl("failed"),
    );
    return () => {
      live = false;
    };
  }, [file]);
  return url;
}

/** One picture: small, its own shape; a press opens it large. Its name while it loads, or if it cannot be shown. */
function Preview({ file, corner }: { file: SentFile; corner?: string }) {
  const t = useMessages(chatMessages).files;
  const url = useImageUrl(file);
  const [open, setOpen] = useState(false);
  if (url === null || url === "failed")
    return (
      <div data-chat-image={url === null ? "loading" : "failed"} className={cn("flex h-24 w-36 items-center justify-center gap-1.5 rounded-2xl border border-dp-line bg-dp-card px-2 text-xs text-dp-text-2", corner)}>
        <Image aria-hidden className="size-3.5 shrink-0" />
        <span title={file.name} className="min-w-0 truncate">
          {file.name}
        </span>
      </div>
    );
  return (
    <>
      <button type="button" data-chat-image="" aria-label={t.open(file.name)} onClick={() => setOpen(true)} className={cn("block cursor-pointer overflow-hidden rounded-2xl border border-dp-line outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70", corner)}>
        <img src={url} alt={file.name} decoding="async" className="block h-32 w-auto max-w-56 min-w-16 object-cover" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent centred className="max-h-[90vh] w-auto max-w-[90vw] p-2">
          <DialogTitle className="sr-only">{file.name}</DialogTitle>
          <img src={url} alt={file.name} className="block max-h-[85vh] max-w-[88vw] object-contain" />
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The pictures a message went with, above its words, as the field showed them; a corner that meets the bubble tightens. */
export function SentImages({ files, className }: { files: readonly SentFile[]; className?: string }) {
  if (files.length === 0) return null;
  return (
    <div className={cn("flex max-w-[80%] flex-wrap justify-end gap-1.5", className)}>
      {files.map((file, i) => (
        <Preview key={file.id} file={file} corner={i === files.length - 1 ? "rounded-br-md" : undefined} />
      ))}
    </div>
  );
}
