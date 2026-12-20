import { useState, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { confirmAction } from "@/components/confirm";
import { Button } from "@/components/ui/button";
import { beginAnew, bringBackCopy, damagedOf, type Damaged } from "@/engine/damaged";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { AccentButton } from "@/shell/buttons";
import { Busy } from "./Busy";
import { useEngineLink } from "./beside/browser/useEngine";
import { chatMessages } from "./messages";

/**
 * `children`, or, while the chats' database stops the engine, what the person can do about it: every chat waits on that.
 * Answered, the engine starts: that is said until it is known how it went, as a chat keeps its last failure till then.
 */
export function UnlessDamaged({ children }: { children: ReactNode }) {
  const t = useMessages(chatMessages).link;
  const link = useEngineLink();
  const damaged = link.phase === "blocked" ? damagedOf(link.error) : null;
  const [wasDamaged, setWasDamaged] = useState(false);
  const starting = link.phase === "connecting" && wasDamaged;
  if (damaged && !wasDamaged) setWasDamaged(true);
  if (!damaged && wasDamaged && !starting) setWasDamaged(false);
  if (damaged) return <DamagedPane damaged={damaged} />;
  return starting ? <Busy text={t.connecting} /> : children;
}

/**
 * The chats' database is gone, empty or damaged, and the engine does not start on it. Two answers, each the person's press
 * alone: the copy on offer, or no chats at all, which asks once more. Which copy, and from when, is what the link says: once
 * a copy was refused too, it offers the one before it.
 */
export function DamagedPane({ damaged: { copyAt, detail } }: { damaged: Damaged }) {
  const t = useMessages(chatMessages).damaged;
  const [busy, setBusy] = useState(false);
  const run = async (act: () => Promise<void>, failed: string) => {
    setBusy(true);
    try {
      await act();
    } catch (error) {
      // Said apart from this pane: the engine is tried again meanwhile, and the pane goes with the old answer.
      toastError(failed, { error });
    } finally {
      setBusy(false);
    }
  };
  const begin = async () => {
    const yes = await confirmAction({ title: t.beginAsk, description: copyAt === null ? t.beginNone : t.beginCopy(when(copyAt)), confirm: t.begin, cancel: t.cancel, destructive: true });
    if (yes) await run(beginAnew, t.beginFailed);
  };
  return (
    <div data-chats-damaged={copyAt === null ? "no-copy" : "copy"} className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto p-6">
      <div role="alert" className="flex w-full max-w-lg gap-2.5">
        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-dp-wait" />
        <div className="flex min-w-0 flex-col gap-1 text-(length:--text-ui) leading-5">
          <p className="font-medium text-dp-text">{t.title}</p>
          <p className="text-dp-text-2">{copyAt === null ? t.noCopy : t.copy}</p>
          <p className="text-dp-text-2">{t.aside}</p>
          {detail && <p className="mt-1 max-h-24 overflow-y-auto font-mono text-xs leading-4 break-words text-dp-text-2 select-text">{detail}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {copyAt !== null && (
              <AccentButton data-bring-back="" disabled={busy} onClick={() => void run(bringBackCopy, t.bringFailed)}>
                {t.bring(when(copyAt))}
              </AccentButton>
            )}
            <Button type="button" variant="outline" data-begin-anew="" disabled={busy} onClick={() => void begin()}>
              {t.begin}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

const MOMENT = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const when = (at: number): string => MOMENT.format(at);
