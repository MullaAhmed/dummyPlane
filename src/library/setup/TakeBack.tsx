import { useState } from "react";
import { toast } from "sonner";
import { confirmAction } from "@/components/confirm";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { setupMessages } from "../setupMessages";
import { useSetup } from "../setupStore";
import { useSetupActs } from "./acts";

/** Takes back all the person approved in the project, after a question that says what becomes of the agents. Nothing to take: no button. */
export function TakeBack({ projectId, approved, onTaken }: { projectId: string; approved: number; onTaken: () => void }) {
  const t = useMessages(setupMessages);
  const acts = useSetupActs();
  const [busy, setBusy] = useState(false);
  if (!acts || approved === 0) return null;
  const take = async () => {
    if (!(await confirmAction({ title: t.takeBackTitle, description: t.takeBackWhat(approved), confirm: t.takeBackYes, cancel: t.takeBackNo }))) return;
    setBusy(true);
    try {
      const taken = await useSetup.getState().takeBack(acts.takeBack, projectId);
      toast.success(t.tookBack(taken), { description: t.tookBackNext });
    } catch (error) {
      toastError(t.takeBackFailed, { error });
    } finally {
      setBusy(false);
      onTaken();
    }
  };
  return (
    <Button type="button" variant="ghost" size="sm" data-take-back="" disabled={busy} onClick={() => void take()} className="w-full justify-start text-dp-text-2 hover:text-dp-text">
      {t.takeBack}
    </Button>
  );
}
