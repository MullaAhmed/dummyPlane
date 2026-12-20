import { useState } from "react";
import { toast } from "sonner";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { COLUMN, Head, PAGE } from "@/plugins/parts";
import { SETTING_HINT } from "@/settings/parts";
import { AccentButton } from "@/shell/buttons";
import { setupMessages } from "../setupMessages";
import { useSetup } from "../setupStore";
import type { SetupWaiting } from "../types";
import { useSetupActs } from "./acts";
import { ChangedNotice, useSeen } from "./Texts";
import { canApprove, versionsOf, WaitsList } from "./WaitsList";

/**
 * "Waiting for you" in the Library: all of the project's setup that is not approved, what the person started without
 * included, with the one press that approves it, under the list and never before it.
 */
export function WaitingPage({ projectId, waiting }: { projectId: string; waiting: SetupWaiting }) {
  const t = useMessages(setupMessages);
  const acts = useSetupActs();
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const another = useSeen(versionsOf(waiting.waits));
  const approvable = waiting.waits.filter(canApprove);

  const approve = async () => {
    if (!acts) return;
    setBusy(true);
    setChanged(false);
    try {
      const decided = await useSetup.getState().decide(acts.approve, projectId, {}, approvable);
      if (decided.status === "changed") setChanged(true);
      else if (decided.saved) toast.success(t.approved(approvable.length), { description: t.later });
      else toast.warning(t.notSaved);
    } catch (error) {
      toastError(t.approveFailed, { error });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label={t.waiting} data-library-waiting="" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Head title={t.waiting} />
      <div className={PAGE}>
        <div className={COLUMN}>
          <p className={SETTING_HINT}>{t.waitingHint}</p>
          {(changed || another) && <ChangedNotice />}
          <WaitsList projectId={projectId} waiting={waiting} />
          {acts && approvable.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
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
