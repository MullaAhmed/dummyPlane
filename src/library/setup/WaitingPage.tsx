import { useState } from "react";
import { ShieldQuestion } from "lucide-react";
import { toast } from "sonner";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { KIT_DETAIL } from "@/libraryPage/kitParts";
import { useAnswerHold } from "@/lib/useAnswerHold";
import { cn } from "@/lib/utils";
import { COLUMN, Head, PAGE } from "@/plugins/parts";
import { SETTING_HINT } from "@/settings/parts";
import { AccentButton } from "@/shell/buttons";
import { setupMessages } from "../setupMessages";
import { useSetup } from "../setupStore";
import type { SetupWaiting } from "../types";
import { useSetupActs } from "./acts";
import { ChangedNotice, useSeen } from "./Texts";
import { canApprove, versionsOf, WaitsList, WaitsSummary } from "./WaitsList";

/**
 * "Waiting for you" in the Library: all of the project's setup that is not approved, what the person started without
 * included, with the one press that approves it, under the list and never before it. `at`: a folder of the project other
 * than its own, a worktree say, whose files are its own version, with who runs there.
 */
export function WaitingPage({ projectId, at, waiting, onDecided }: { projectId: string; at?: { folder: string; agents: readonly string[] }; waiting: SetupWaiting; onDecided: () => void }) {
  const t = useMessages(setupMessages);
  const acts = useSetupActs();
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const another = useSeen(versionsOf(waiting.waits));
  const hold = useAnswerHold(JSON.stringify(versionsOf(waiting.waits)));
  const approvable = waiting.waits.filter(canApprove);

  const approve = async () => {
    if (!acts) return;
    setBusy(true);
    setChanged(false);
    try {
      const decided = await useSetup.getState().decide(acts.approve, projectId, at ? { folder: at.folder } : {}, approvable);
      if (decided.status === "changed") setChanged(true);
      else if (decided.saved) toast.success(t.approved(approvable.length), { description: t.later });
      else toast.warning(t.notSaved);
    } catch (error) {
      toastError(t.approveFailed, { error });
    } finally {
      setBusy(false);
      onDecided();
    }
  };

  return (
    <section aria-label={t.waiting} data-library-waiting="" className={KIT_DETAIL}>
      <div className={PAGE}>
        <div className={cn(COLUMN, "gap-4")}>
          <Head icon={ShieldQuestion} title={t.waiting} />
          {at && (
            <div data-waiting-in={at.folder}>
              <p className="text-(length:--text-ui) leading-5 text-dp-text">{t.inFolder(at.agents)}</p>
              <p className="font-mono text-xs break-all text-dp-text-2">{at.folder}</p>
            </div>
          )}
          {waiting.waits.length > 0 ? (
            <div className="flex flex-col gap-3">
              <p className={SETTING_HINT}>{t.waitingHint}</p>
              <WaitsSummary projectId={projectId} folder={at?.folder} waiting={waiting} />
            </div>
          ) : (
            !waiting.fault && (
              <div data-nothing-waits="">
                <p className="text-(length:--text-ui) leading-5 text-dp-text">{t.nothingWaits}</p>
                <p className={SETTING_HINT}>{t.nothingWaitsHint}</p>
              </div>
            )
          )}
          {(changed || another) && <ChangedNotice />}
          <WaitsList projectId={projectId} folder={at?.folder} waiting={waiting} />
          {acts && approvable.length > 0 && (
            <div ref={hold} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <AccentButton data-approve="" disabled={busy} onClick={() => void approve()}>
                {t.approve}
              </AccentButton>
              <p className={SETTING_HINT}>{t.later}</p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
