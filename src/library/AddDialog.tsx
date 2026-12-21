import { useState, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { AGENTS } from "@/agents/catalog";
import { showPreset } from "@/agentPresets/presetsIntentStore";
import { canvasMessages } from "@/canvas/messages";
import { permissionHelpFor } from "@/canvas/permissionHelp";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { approvalText } from "@/engine/approvalText";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { CARD } from "@/plugins/parts";
import { AccentButton, QuietButton } from "@/shell/buttons";
import { addToMine, lookAtCopy, showAdded, type PresetToAdd, type ToAdd } from "./addToMine";
import { libraryMessages } from "./messages";
import type { LibraryItem } from "./types";
import { approvalOf } from "./view";

/** Whether `item` can become one of the person's own: a preset or a fleet type in the version they approved. */
export const canAdd = (item: LibraryItem): boolean => (item.kind === "preset" || item.kind === "fleet") && item.held === null && approvalOf(item) === "approved";

/**
 * "Add to mine": first what it lets an agent do, then the person's yes saves just that, and its editor opens for what its
 * author left out. `onStale`: another version is there by now, so the Library is read again.
 */
export function AddToMine({ projectId, item, configDir, onStale }: { projectId: string; item: LibraryItem; configDir: string | null; onStale: () => void }) {
  const t = useMessages(libraryMessages);
  const [toAdd, setToAdd] = useState<ToAdd | null>(null);
  const [busy, setBusy] = useState(false);
  const look = async () => {
    setBusy(true);
    try {
      const found = await lookAtCopy(projectId, item, configDir ?? undefined);
      if (found) return setToAdd(found);
      toast.warning(t.addStale);
      onStale();
    } catch (error) {
      toastError(t.addFailed, { error });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button type="button" variant="outline" size="sm" data-add-to-mine="" disabled={busy} onClick={() => void look()}>
        {t.addToMine}
      </Button>
      {toAdd && <AddDialog toAdd={toAdd} shared={item.name} onClose={() => setToAdd(null)} />}
    </>
  );
}

function AddDialog({ toAdd, shared, onClose }: { toAdd: ToAdd; shared: string; onClose: () => void }) {
  const t = useMessages(libraryMessages);
  const [busy, setBusy] = useState(false);
  const { projectId, kind, presets, fleet } = toAdd;
  // The person has this very preset: there is nothing to add, and theirs is what they look for.
  const [only] = presets;
  const mine = kind === "preset" ? only.mine : null;
  const name = fleet?.name ?? only.name;

  const add = async () => {
    setBusy(true);
    try {
      const added = await addToMine(toAdd);
      toast.success(t.added(added.name), added.fill.length > 0 ? { description: t.fillIn(added.fill.map((one) => `${one.name} (${one.server})`)) } : undefined);
      onClose();
      showAdded(added);
    } catch (error) {
      toastError(t.addFailed, { error });
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent showCloseButton={false} data-add-dialog="" className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="break-words">{mine ? t.addedBefore(shared) : t.addTitle(shared)}</DialogTitle>
          <DialogDescription>{mine ? t.addedBeforeHint : t.addHint}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          {name !== shared && <p className="text-(length:--text-ui) leading-5 break-words text-dp-text">{t.addRenamed(shared, name)}</p>}
          {presets.length === 0 && <p className="text-(length:--text-ui) leading-5 text-dp-text">{t.addNoPreset}</p>}
          {presets.map((preset) => (
            <section key={preset.key} aria-label={preset.name} data-adds={preset.key} className="flex flex-col gap-1.5">
              {kind === "fleet" && (
                <h3 className="flex flex-wrap items-baseline gap-x-2 text-(length:--text-ui) font-medium text-dp-text">
                  {t.addPreset(preset.name)}
                  {preset.mine !== null && <span className="text-xs font-normal text-dp-text-2">{t.addHasPreset}</span>}
                </h3>
              )}
              <GivesList preset={preset} />
            </section>
          ))}
        </DialogBody>
        <DialogFooter>
          <QuietButton onClick={onClose}>{t.cancel}</QuietButton>
          {mine ? (
            <AccentButton
              size="lg"
              data-open-mine=""
              onClick={() => {
                onClose();
                showPreset(projectId, mine);
              }}
            >
              {t.openMine}
            </AccentButton>
          ) : (
            <AccentButton size="lg" data-confirm-add="" disabled={busy} onClick={() => void add()}>
              {t.addToMine}
            </AccentButton>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** All one preset gives an agent, what can do the most first. Other people's words: plain text, no character of it hidden. */
function GivesList({ preset: { gives, fill } }: { preset: PresetToAdd }) {
  const t = useMessages(libraryMessages);
  const sel = useMessages(canvasMessages).selection;
  const plain = (text: string) => approvalText(text).text;
  const empty = (server: string, name: string) => fill.some((one) => one.server === server && one.name === name);
  const lists = [
    [t.gives.servers, gives.servers],
    [t.gives.plugins, gives.plugins],
    [t.gives.skills, gives.skills],
    [t.gives.subagents, gives.subagents],
  ] as const;
  return (
    <dl className={CARD}>
      <Given label={t.gives.permission} what="permission" warns={gives.permission === "work"}>
        {gives.permission ? sel.permissions[gives.permission] : t.gives.ownPermission}
        {gives.permission && <span className="block text-xs text-dp-text-2">{permissionHelpFor(sel, gives.agent)[gives.permission]}</span>}
      </Given>
      {gives.chrome && (
        <Given label={t.gives.chrome} what="chrome" warns>
          {t.gives.chromeHint}
        </Given>
      )}
      {gives.carried.length > 0 && (
        <Given label={t.gives.carried} what="carried" warns>
          <span className="flex flex-col gap-1.5">
            {gives.carried.map((server) => (
              <span key={server.name} className="block">
                <code className="block rounded-md border border-dp-line bg-dp-field px-2 py-1 font-mono text-xs leading-5 break-all whitespace-pre-wrap">{plain([server.command, ...server.args].join(" "))}</code>
                {Object.entries(server.env).map(([name, value]) => (
                  <span key={name} className="block font-mono text-xs leading-5 break-all text-dp-text-2">{empty(server.name, name) ? t.gives.youFill(plain(name)) : plain(`${name}=${value}`)}</span>
                ))}
              </span>
            ))}
          </span>
        </Given>
      )}
      {lists.map(([label, names]) =>
        names.length === 0 ? null : (
          <Given key={label} label={label} what={label}>
            {plain(names.join(", "))}
          </Given>
        ),
      )}
      <Given label={t.agent} what="agent">
        {AGENTS[gives.agent]?.label ?? gives.agent}
      </Given>
      <Given label={t.model} what="model">
        {gives.model ? plain([gives.model, gives.effort].filter(Boolean).join(", ")) : t.gives.ownModel}
      </Given>
      {gives.instructions.trim() && (
        <Given label={t.instructions} what="instructions">
          <span className="block max-h-40 overflow-y-auto break-words whitespace-pre-wrap">{plain(gives.instructions)}</span>
        </Given>
      )}
    </dl>
  );
}

function Given({ label, what, warns = false, children }: { label: string; what: string; warns?: boolean; children: ReactNode }) {
  return (
    <div data-gives={what} className="flex flex-col gap-0.5 px-3 py-2 text-(length:--text-ui) leading-5 sm:flex-row sm:gap-4">
      <dt className="flex w-36 shrink-0 items-start gap-1.5 text-dp-text-2">
        {warns && <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-dp-wait" />}
        {label}
      </dt>
      <dd className="min-w-0 flex-1 break-words text-dp-text">{children}</dd>
    </div>
  );
}
