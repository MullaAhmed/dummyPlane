import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { approvalText } from "@/engine/approvalText";
import { messageOf } from "@/engine/connection";
import { engineLink } from "@/engine/link";
import { EngineBusy, engineOnThisPc, removeEngine, type BackgroundCommand } from "@/engine/removeEngine";
import { messages, useMessages } from "@/i18n";
import { AccentButton, QuietButton } from "@/shell/buttons";
import { Code } from "@/worktrees/fresh/Code";
import { settingsMessages } from "../messages";
import { SettingRow, SettingsGroup } from "../parts";

/** The removal as its window shows it; no window while there is none. */
export type Removal = { step: "ask" } | { step: "removing" } | { step: "busy"; chats: number; commands: readonly BackgroundCommand[] } | { step: "failed"; error: unknown };

/** Whether there is an engine to remove; null until it is known. Asked again when its link changes: a chat may have got it. */
function useEngineHere() {
  const [here, setHere] = useState<boolean | null>(null);
  const asked = useRef(0);
  const ask = useCallback(() => {
    const turn = ++asked.current;
    // Not known, it is not offered: as where there is none.
    const tell = (answer: boolean | null) => turn === asked.current && setHere(answer);
    engineOnThisPc().then(tell, () => tell(null));
  }, []);
  useEffect(() => {
    ask();
    return engineLink.onChange(ask);
  }, [ask]);
  return { here, ask };
}

/** What failed, without the code the app reads (`engine-failed: …`). */
const plain = (error: unknown) => messageOf(error).replace(/^engine-\w+:\s*/, "");

/** Folders that stayed are named until the toast is closed: they are the person's to look at. */
export function sayRemoved(stayed: readonly string[]) {
  const t = messages(settingsMessages).chatEngine;
  toast.success(t.removed, stayed.length > 0 ? { description: <span className="break-all whitespace-pre-line">{t.stayed(stayed)}</span>, duration: Infinity } : undefined);
}

/** General's last group: the engine that runs the chats, which the person can take off this PC. No chat goes with it. */
export function EngineGroup() {
  const { here, ask } = useEngineHere();
  const [removal, setRemoval] = useState<Removal | null>(null);
  const remove = async () => {
    setRemoval({ step: "removing" });
    try {
      const stayed = await removeEngine();
      setRemoval(null);
      sayRemoved(stayed);
    } catch (error) {
      setRemoval(error instanceof EngineBusy ? { step: "busy", chats: error.chats, commands: error.commands } : { step: "failed", error: plain(error) });
    } finally {
      ask();
    }
  };
  return (
    <>
      <EngineRow here={here} onOpen={() => setRemoval({ step: "ask" })} />
      <RemoveEngineDialog removal={removal} onClose={() => setRemoval(null)} onRemove={() => void remove()} />
    </>
  );
}

export function EngineRow({ here, onOpen }: { here: boolean | null; onOpen: () => void }) {
  const t = useMessages(settingsMessages).chatEngine;
  return (
    <SettingsGroup label={t.group}>
      <SettingRow
        data-setting="chat-engine"
        label={t.label}
        hint={here === false ? t.goneHint : t.hint}
        labels={false}
        control={({ describedBy }) =>
          here && (
            <Button variant="outline" size="sm" aria-describedby={describedBy} onClick={onOpen}>
              {t.open}
            </Button>
          )
        }
      />
    </SettingsGroup>
  );
}

/** The question, the wait, and why nothing was removed: one window. Cancel has the keyboard first; no way round a refusal. */
export function RemoveEngineDialog({ removal, onClose, onRemove }: { removal: Removal | null; onClose: () => void; onRemove: () => void }) {
  const t = useMessages(settingsMessages).chatEngine;
  const out = useRef<HTMLButtonElement>(null);
  const busy = removal?.step === "removing";
  const refused = removal?.step === "busy" || removal?.step === "failed";
  // The button that was pressed is gone once refused: the keyboard goes to the way out.
  useEffect(() => {
    if (refused) out.current?.focus();
  }, [refused]);
  return (
    <Dialog open={removal !== null} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        showCloseButton={false}
        data-engine-removal={removal?.step}
        // Refused, the reason is what there is to read: nothing is being removed any more.
        {...(refused ? { "aria-describedby": undefined } : {})}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          out.current?.focus();
        }}
        className="flex max-h-[85vh] flex-col sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          {!refused && <DialogDescription>{t.goes}</DialogDescription>}
        </DialogHeader>
        {removal?.step === "busy" ? (
          <Refusal chats={removal.chats} commands={removal.commands} />
        ) : removal?.step === "failed" ? (
          <InlineProblem place="row" title={t.failed} error={removal.error} />
        ) : (
          <div className="grid gap-1 text-(length:--text-ui) leading-5 text-dp-text-2">
            <p>{t.stays}</p>
            <p>{t.next}</p>
          </div>
        )}
        <DialogFooter>
          <QuietButton ref={out} aria-disabled={busy || undefined} className="aria-disabled:opacity-50" onClick={() => !busy && onClose()}>
            {refused ? t.close : t.cancel}
          </QuietButton>
          {!refused && (
            // Not `disabled`, which would drop the keyboard: pressed again while busy, it does nothing.
            <AccentButton size="lg" aria-busy={busy || undefined} aria-disabled={busy || undefined} className="aria-disabled:opacity-70" onClick={() => !busy && onRemove()}>
              {busy && <Loader2 aria-hidden className="motion-safe:animate-spin" />}
              {busy ? t.removing : t.remove}
            </AccentButton>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Why nothing was removed. A chat's name and its command are other people's texts: what a screen would not draw is named. */
function Refusal({ chats, commands }: { chats: number; commands: readonly BackgroundCommand[] }) {
  const t = useMessages(settingsMessages).chatEngine;
  return (
    <div role="alert" data-engine-refusal="" className="flex min-h-0 gap-2 text-(length:--text-ui) leading-5">
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-dp-wait" />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
        <div>
          <p className="font-medium text-dp-text">{t.nothing}</p>
          {chats > 0 && <p className="text-dp-text-2">{t.chats(chats)}</p>}
          {chats === 0 && commands.length === 0 && <p className="text-dp-text-2">{t.getting}</p>}
        </div>
        {commands.length > 0 && (
          <>
            <p className="text-dp-text-2">{t.commands}</p>
            <ul className="flex min-h-0 flex-col gap-2 overflow-y-auto">
              {commands.map(({ chat, command }, index) => (
                <li key={index} className="flex shrink-0 flex-col gap-1">
                  <span className="text-xs break-words text-dp-text">{chat ? approvalText(chat).text : t.unnamed}</span>
                  <Code>{approvalText(command).text}</Code>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
