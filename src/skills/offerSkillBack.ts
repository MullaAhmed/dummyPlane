import { toast } from "sonner";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { restoreProjectSkill } from "./ipc";
import { skillsMessages } from "./messages";
import { reloadSkills } from "./skillsStore";

/** The toast after a delete, with its Undo. It stays until closed: the skill is kept until the app next starts. */
export function offerSkillBack(projectId: string, name: string, kept: string): void {
  const t = messages(skillsMessages);
  const offer = () => toast.success(t.deleted(name), { duration: Infinity, closeButton: true, action: { label: t.undo, onClick: () => void undo() } });
  const undo = async () => {
    try {
      const outcome = await restoreProjectSkill(projectId, name, kept);
      if (outcome.status === "taken") {
        toastError(t.restoreFailed, { next: t.restoreTaken(name) });
        offer();
        return;
      }
      void reloadSkills(projectId);
    } catch (error) {
      toastError(t.restoreFailed, { error });
      offer();
    }
  };
  offer();
}
