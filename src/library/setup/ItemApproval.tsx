import { useState } from "react";
import { Check } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/EmptyState";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { useAnswerHold } from "@/lib/useAnswerHold";
import { Part } from "@/plugins/parts";
import { SETTING_HINT } from "@/settings/parts";
import { AccentButton } from "@/shell/buttons";
import { libraryMessages } from "../messages";
import { setupMessages } from "../setupMessages";
import { useSetup } from "../setupStore";
import type { LibraryItem } from "../types";
import { approvalOf } from "../view";
import { useSetupActs } from "./acts";
import { ChangedNotice, TextList, useSeen, useTexts } from "./Texts";

/** Whether an item still needs the person's approval: one held cannot be approved, it says why itself. */
export const isPending = (item: LibraryItem): boolean => ["waiting", "changed"].includes(approvalOf(item) ?? "");

/**
 * The person's approval of one item, at the end of its page: every text it would approve, those of what it names too,
 * then the press. Nothing to press while the texts are not there: nobody read them.
 */
export function ItemApproval({ projectId, item }: { projectId: string; item: LibraryItem }) {
  const t = useMessages(libraryMessages);
  if (approvalOf(item) === null) return null;
  return (
    <Part label={t.approvalTitle}>
      {isPending(item) ? (
        <Pending projectId={projectId} item={item} />
      ) : (
        <p data-approval="approved" className="flex items-center gap-1.5 text-(length:--text-ui) text-dp-text-2">
          <Check aria-hidden className="size-4 shrink-0 text-dp-ok" />
          {t.approval.approved}
        </p>
      )}
    </Part>
  );
}

function Pending({ projectId, item }: { projectId: string; item: LibraryItem }) {
  const t = useMessages(libraryMessages);
  const acts = useSetupActs();
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState(false);
  const another = useSeen([String(item.fingerprint)]);
  const { texts, problem } = useTexts(projectId, undefined, item.id, item.fingerprint);
  // The buttons come with the texts, and again with another version of them.
  const hold = useAnswerHold(texts);

  const approve = async () => {
    if (!acts) return;
    setBusy(true);
    setRefused(false);
    try {
      const decided = await useSetup.getState().decide(acts.approve, projectId, {}, [item]);
      if (decided.status === "changed") setRefused(true);
      else if (decided.saved) toast.success(t.approvedItem(item.name), { description: setupMessages.later });
      else toast.warning(setupMessages.notSaved);
    } catch (error) {
      toastError(setupMessages.approveFailed, { error });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-approval={item.approval} className="flex min-w-0 flex-col gap-3">
      <p className={SETTING_HINT}>{t.approveHint}</p>
      {(refused || another) && <ChangedNotice />}
      {problem ?? (texts ? <TextList texts={texts} /> : <EmptyState grace>{setupMessages.reading}</EmptyState>)}
      {acts && texts && texts.length > 0 && (
        <div ref={hold} className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <AccentButton data-approve="" disabled={busy} onClick={() => void approve()}>
            {setupMessages.approve}
          </AccentButton>
          <p className={SETTING_HINT}>{setupMessages.later}</p>
        </div>
      )}
    </div>
  );
}
