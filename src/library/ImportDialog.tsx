import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { cn } from "@/lib/utils";
import { AccentButton, QuietButton } from "@/shell/buttons";
import { libraryMessages } from "./messages";
import { useLibrary } from "./store";
import type { Arriving, ImportLook, ItemRef } from "./types";
import { tickOf } from "./view";

/** Can come in: whole, and nothing of that name is here. */
const comes = (item: Arriving) => item.held === null && item.there === "nothing";

/** "Import from a file": asks for the file, shows what it holds, and brings in what is ticked. `onBrought`: the first that came. */
export function ImportButton({ projectId, className, onBrought }: { projectId: string; className?: string; onBrought: (first: ItemRef | undefined) => void }) {
  const t = useMessages(libraryMessages);
  const [shown, setShown] = useState<(ImportLook & { path: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const pick = async () => {
    setBusy(true);
    try {
      setShown(await useLibrary.getState().pickImport(projectId));
    } catch (error) {
      toastError(t.importReadFailed, { error });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button type="button" variant="ghost" size="sm" data-library-import="" disabled={busy} onClick={() => void pick()} className={cn("justify-start text-dp-text-2 hover:text-dp-text", className)}>
        {t.import}
      </Button>
      {shown && <ImportDialog projectId={projectId} shown={shown} onBrought={onBrought} onClose={() => setShown(null)} />}
    </>
  );
}

/** What an export holds, before any of it is written: what can come is ticked, what cannot says why. */
function ImportDialog({ projectId, shown, onBrought, onClose }: { projectId: string; shown: ImportLook & { path: string }; onBrought: (first: ItemRef | undefined) => void; onClose: () => void }) {
  const t = useMessages(libraryMessages);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(shown.items.filter(comes).map(tickOf)));
  const [busy, setBusy] = useState(false);
  const chosen = shown.items.filter((item) => comes(item) && ticked.has(tickOf(item))).map(({ kind, key }) => ({ kind, key }));
  const nameOf = (ref: ItemRef) => shown.items.find((item) => tickOf(item) === tickOf(ref))?.name ?? ref.key;

  const bring = async () => {
    setBusy(true);
    try {
      const { written, kept, failed } = await useLibrary.getState().importFrom(projectId, shown, chosen);
      if (written.length > 0) toast.success(t.imported(written.length), { description: t.importWaits });
      const left = [...kept.map((ref) => t.importKept(nameOf(ref))), ...failed.map(({ item, why }) => `${nameOf(item)}: ${why}`)];
      if (left.length > 0) toast.warning(t.importLeft(left.length), { description: left.join("\n") });
      onClose();
      onBrought(written[0]);
    } catch (error) {
      toastError(t.importFailed, { error });
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent showCloseButton={false} data-import-dialog="" className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t.importTitle}</DialogTitle>
          <DialogDescription>{shown.items.length === 0 ? t.importEmpty : t.importWaits}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-2">
          <p className="px-2 font-mono text-xs break-all text-dp-text-2">{shown.path}</p>
          <ul>
            {shown.items.map((item) => {
              const id = tickOf(item);
              const can = comes(item);
              const why = item.held ? t.held(item.held) : item.there === "same" ? t.importSame : item.there === "other" ? t.importOther : item.description.trim();
              return (
                <li key={id} data-arriving={id}>
                  <label className={cn("flex min-h-8 items-start gap-2 rounded-md px-2 py-1.5 text-(length:--text-ui) leading-5 text-dp-text", can && "cursor-pointer hover:bg-dp-hover")}>
                    <Checkbox
                      className="mt-0.5"
                      checked={can && ticked.has(id)}
                      disabled={!can}
                      onCheckedChange={(next) =>
                        setTicked((held) => {
                          const now = new Set(held);
                          if (next === true) now.add(id);
                          else now.delete(id);
                          return now;
                        })
                      }
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block break-words">{item.name}</span>
                      {why && <span className="block text-xs leading-4 break-words text-dp-text-2">{why}</span>}
                    </span>
                    <span className="shrink-0 text-xs leading-5 text-dp-text-2">{t.kind[item.kind]}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </DialogBody>
        <DialogFooter>
          <QuietButton onClick={onClose}>{t.cancel}</QuietButton>
          <AccentButton size="lg" data-confirm-import="" disabled={busy || chosen.length === 0} onClick={() => void bring()}>
            {t.importYes}
          </AccentButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
