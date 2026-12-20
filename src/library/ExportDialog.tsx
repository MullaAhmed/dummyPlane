import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { InlineProblem } from "@/components/InlineProblem";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { formatSize } from "@/plugins/PluginPage";
import { AccentButton, QuietButton } from "@/shell/buttons";
import { previewExport } from "./ipc";
import { libraryMessages } from "./messages";
import { Lines } from "./ShareDialog";
import { useLibrary } from "./store";
import type { ExportPreview, ItemRef, LibraryItem } from "./types";
import { chosenOf, myFleets, myPlugins, myPresets, noteLines, tickOf, type Mine, type PluginsRead, type Yours } from "./view";

/** A preview waits for the ticking to stop: each one reads the project's files. */
export const PREVIEW_AFTER_MS = 250;

/** A preview and what was ticked when it was asked for. */
type Preview = { key: string; preview: ExportPreview } | { key: string; error: unknown } | null;

/** Tick what goes in one file to send someone; what goes along with it, and what is said of it, before it is written. */
export function ExportDialog({
  projectId,
  items,
  yours,
  plugins,
  onClose,
}: {
  projectId: string;
  items: readonly LibraryItem[];
  yours: Yours;
  plugins: { read: PluginsRead; ask: () => void };
  onClose: () => void;
}) {
  const t = useMessages(libraryMessages);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [read, setRead] = useState<Preview>(null);
  const [busy, setBusy] = useState(false);
  // Its own plugins are listed as it opens; the rest is ready, and never waits for them.
  const { ask } = plugins;
  useEffect(() => ask(), [ask]);

  const presets = useMemo(() => myPresets(yours), [yours]);
  const fleets = useMemo(() => myFleets(yours, items), [yours, items]);
  const installed = useMemo(() => myPlugins(yours), [yours]);
  const chosen = useMemo(() => chosenOf(ticked, items, [...presets, ...fleets, ...installed], yours.presets), [ticked, items, presets, fleets, installed, yours.presets]);
  const nothing = chosen.shared.length === 0 && chosen.own.length === 0;
  // What is asked for, as one value: another tick, and the last answer says nothing of it.
  const key = JSON.stringify(chosen);
  useEffect(() => {
    if (nothing) return;
    // An answer for ticks since changed is dropped: coming late, it would take the place of the one for these.
    let alive = true;
    const timer = setTimeout(() => {
      previewExport(projectId, chosen).then(
        (preview) => alive && setRead({ key, preview }),
        (error: unknown) => alive && setRead({ key, error }),
      );
    }, PREVIEW_AFTER_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // `key` is `chosen`: the same ticks ask once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, key]);

  const current = !nothing && read?.key === key ? read : null;
  const preview = current && "preview" in current ? current.preview : null;

  const write = async () => {
    setBusy(true);
    try {
      const written = await useLibrary.getState().exportTo(projectId, chosen, "library");
      // The person closed the save dialog: nothing to say.
      if (written === null) return;
      // A file may have changed since the preview: nothing was written, and the dialog says why.
      if (written.notes.refused.length > 0) return setRead({ key, preview: written });
      toast.success(t.exported(written.items.length));
      onClose();
    } catch (error) {
      toastError(t.exportFailed, { error });
    } finally {
      setBusy(false);
    }
  };

  const tick = (id: string, on: boolean) =>
    setTicked((held) => {
      const next = new Set(held);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const row = (id: string, name: string, kind: ItemRef["kind"]) => (
    <li key={id}>
      <label className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-(length:--text-ui) text-dp-text hover:bg-dp-hover">
        <Checkbox data-tick={id} checked={ticked.has(id)} onCheckedChange={(next) => tick(id, next === true)} />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <span className="shrink-0 text-xs text-dp-text-2">{t.kind[kind]}</span>
      </label>
    </li>
  );
  const rows = (list: Mine[], kind: ItemRef["kind"]) => list.map((one) => row(one.id, one.name, kind));
  const names = new Map(items.map((item) => [tickOf(item), item.name]));
  const asked = new Set([...chosen.shared, ...chosen.own].map(tickOf));
  const along = preview?.items.filter((ref) => !asked.has(tickOf(ref))) ?? [];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent showCloseButton={false} data-export-dialog className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t.exportTitle}</DialogTitle>
          <DialogDescription>{t.importLater}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          {items.length > 0 && (
            <section aria-label={t.exportShared}>
              <h3 className="dp-label px-2 pb-1">{t.exportShared}</h3>
              <ul>{items.map((item) => row(tickOf(item), item.name, item.kind))}</ul>
            </section>
          )}
          <section aria-label={t.exportYours}>
            <h3 className="dp-label px-2 pb-1">{t.exportYours}</h3>
            <ul>
              {rows(presets, "preset")}
              {rows(fleets, "fleet")}
              {rows(installed, "plugin")}
            </ul>
            {(plugins.read === "reading" || plugins.read === "error") && <p className="px-2 py-1 text-xs text-dp-text-2">{plugins.read === "error" ? t.pluginsFailed : t.readingPlugins}</p>}
          </section>
        </DialogBody>
        {/* Over the buttons, outside the scroll: what the ticks lead to is read while they are made. */}
        <div data-export-preview aria-live="polite" className="flex max-h-48 shrink-0 flex-col gap-3 overflow-y-auto text-(length:--text-ui)">
          {nothing ? (
            <p className="text-dp-text-2">{t.exportPick}</p>
          ) : current && "error" in current ? (
            <InlineProblem place="row" title={t.exportPreviewFailed} error={current.error} />
          ) : preview ? (
            <>
              {preview.notes.refused.length > 0 && <Lines kind="refused" title={t.refusedTitle} lines={noteLines(preview.notes.refused)} />}
              {along.length > 0 && <Lines kind="along" title={t.goesAlong} lines={along.map((ref) => `${t.kind[ref.kind]} ${names.get(tickOf(ref)) ?? ref.key}`)} />}
              {preview.notes.leftOut.length > 0 && <Lines kind="leftOut" lines={noteLines(preview.notes.leftOut)} />}
              {preview.notes.warned.length > 0 && <Lines kind="warned" title={t.warnedTitle} lines={noteLines(preview.notes.warned)} />}
              {preview.notes.needs.length > 0 && <Lines kind="needs" lines={noteLines(preview.notes.needs)} />}
              {preview.size !== null && <p className="text-xs text-dp-text-2">{t.exportSize(formatSize(preview.size))}</p>}
            </>
          ) : (
            <p className="text-dp-text-2">{t.preparing}</p>
          )}
        </div>
        <DialogFooter>
          <QuietButton onClick={onClose}>{t.cancel}</QuietButton>
          <AccentButton size="lg" data-confirm-export disabled={busy || preview === null || preview.size === null} onClick={() => void write()}>
            {t.export}
          </AccentButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
