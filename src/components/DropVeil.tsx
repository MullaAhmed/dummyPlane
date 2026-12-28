import type { RefObject } from "react";
import { Ban, Paperclip } from "lucide-react";
import { useStore } from "zustand";
import { canvasMessages } from "@/canvas/messages";
import { useMessages } from "@/i18n";
import { fileDragStore } from "@/lib/fileTaker";
import { cn } from "@/lib/utils";

/** Over a node, or the chat view, while files are dragged over it: that they will be attached, or why they cannot be. Lets the pointer through. */
export function DropVeil({ scope }: { scope: RefObject<Element | null> }) {
  const over = useStore(fileDragStore, (s) => s.scope !== null && s.scope === scope.current);
  const refuses = useStore(fileDragStore, (s) => s.refuses);
  const t = useMessages(canvasMessages).drop;
  if (!over) return null;
  const Icon = refuses ? Ban : Paperclip;
  return (
    <div data-drop-veil={refuses ? "refuses" : "takes"} aria-hidden className={cn("pointer-events-none absolute inset-0 z-50 grid place-items-center rounded-xl border-2 border-dashed bg-dp-surface/70 p-4", refuses ? "border-dp-line" : "border-dp-accent")}>
      <span className="flex max-w-full items-center gap-2 rounded-lg border border-dp-line bg-(--dp-sticky-ground) px-3 py-2 text-(length:--text-ui) leading-5 font-medium text-dp-text dp-chrome-text">
        <Icon aria-hidden className="size-4 shrink-0" />
        {refuses ?? t.attach}
      </span>
    </div>
  );
}
