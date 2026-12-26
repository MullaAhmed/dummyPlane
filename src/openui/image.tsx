import { useContext, useState } from "react";
import { ImageIcon, ImageOff } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { LOCAL_PATH, type ImageRefusal } from "@/ipc/outputImage";
import { ImageRevision, useOutputImage } from "./imageCache";
import { openuiMessages } from "./messages";
import { FOCUS } from "./plainParts";

/** A thumbnail's width when the agent gives none, and the bounds of one it gives (the output is about 560 pixels wide). */
export const DEFAULT_WIDTH = 160;
export const MIN_WIDTH = 48;
export const MAX_WIDTH = 520;

/** The width hint of an Image: a number of pixels, kept within the bounds; anything else is the default. */
export function thumbnailWidth(width: unknown): number {
  return typeof width === "number" && Number.isFinite(width) ? Math.round(Math.min(Math.max(width, MIN_WIDTH), MAX_WIDTH)) : DEFAULT_WIDTH;
}

/** Why a placeholder stands where an image should: the command's refusals, a path that is not absolute and local, a file that does not draw. */
type Reason = ImageRefusal | "path" | "broken" | "web";

const words = (value: unknown) => (typeof value === "string" ? value : typeof value === "number" ? String(value) : "").trim();

/** The file's own name, for a placeholder: both separators, whatever the platform. */
const fileName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/**
 * A picture from a file of this machine, drawn as a thumbnail the user clicks to
 * see larger (Escape closes it). The file is read by one command that answers
 * for image files only (`./imageCache.ts`); one that is missing, refused or
 * does not draw leaves a small placeholder saying why, never a broken image.
 */
export function Picture(props: { path: unknown; alt: unknown; caption?: unknown; width?: unknown }) {
  const t = useMessages(openuiMessages);
  const path = words(props.path);
  const alt = words(props.alt);
  const caption = words(props.caption);
  const width = thumbnailWidth(props.width);
  const image = useOutputImage(path, useContext(ImageRevision));
  const [open, setOpen] = useState(false);
  // A file that passed the command's checks but does not draw (cut short): its URL, not the file, is what failed.
  const [failed, setFailed] = useState<string | null>(null);
  const url = image.status === "ready" ? image.url : null;
  // The command refuses a relative or network path with the words of any refusal; the page knows which it was.
  const refusal = image.status === "refused" ? (image.reason === "refused" && !LOCAL_PATH.test(path) ? "path" : image.reason) : null;
  const reason: Reason | null = refusal ?? (url && failed === url ? "broken" : null);

  return (
    <figure data-image className="m-0 flex max-w-full min-w-0 flex-col gap-1 self-start" style={{ width }}>
      {reason ? (
        <Placeholder reason={reason} alt={alt} path={path} />
      ) : url ? (
        <button
          type="button"
          aria-label={t.enlargeImage(alt)}
          onClick={() => setOpen(true)}
          className={cn("block w-full cursor-pointer overflow-hidden rounded-md border border-dp-line bg-dp-surface", FOCUS)}
        >
          <img src={url} alt={alt} draggable={false} onError={() => setFailed(url)} className="block h-auto w-full" />
        </button>
      ) : (
        <div data-image-loading role="img" aria-label={t.imageLoading} className="flex aspect-[4/3] w-full items-center justify-center rounded-md border border-dp-line bg-dp-surface">
          <ImageIcon aria-hidden className="size-4 text-dp-text-3" />
        </div>
      )}
      {caption && (
        <figcaption className="line-clamp-2 text-xs break-words text-dp-text-2" title={caption}>
          {caption}
        </figcaption>
      )}
      {url && !reason && (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent centred className="sm:max-w-4xl">
            <DialogHeader>
              <DialogTitle className="truncate text-sm font-medium">{alt || fileName(path)}</DialogTitle>
              <DialogDescription className={cn(!caption && "sr-only")}>{caption || fileName(path)}</DialogDescription>
            </DialogHeader>
            <img src={url} alt={alt} className="mx-auto block max-h-[calc(100dvh-14rem)] w-auto max-w-full rounded-md border border-dp-line bg-dp-surface object-contain" />
          </DialogContent>
        </Dialog>
      )}
    </figure>
  );
}

/** Why an image is not there, small, at the thumbnail's width: the reason first, the file's name under it. */
export function Placeholder(props: { reason: Reason; alt: string; path: string }) {
  const t = useMessages(openuiMessages);
  const why = {
    notFound: t.imageNotFound,
    refused: t.imageRefused,
    path: t.imagePath,
    tooLarge: t.imageTooLarge,
    unreadable: t.imageUnreadable,
    elsewhere: t.imageElsewhere,
    broken: t.imageBroken,
    web: t.imageWeb,
  }[props.reason];
  return (
    <div
      data-image-placeholder={props.reason}
      role="img"
      aria-label={`${props.alt || fileName(props.path)}: ${why}`}
      className="flex min-h-16 w-full min-w-0 flex-col items-center justify-center gap-0.5 rounded-md border border-dashed border-dp-line bg-dp-surface px-2 py-2.5 text-center"
    >
      <ImageOff aria-hidden className="size-4 shrink-0 text-dp-text-3" />
      <span className="text-(length:--text-ui) leading-5 text-dp-text-2">{why}</span>
      <span className="max-w-full truncate text-xs text-dp-text-3" title={props.path}>
        {fileName(props.path)}
      </span>
    </div>
  );
}
