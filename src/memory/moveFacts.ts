import { toast } from "sonner";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { aboutOf } from "./facts";
import { memoryWriteFact, type Fact } from "./ipc";
import { memoryChanged } from "./memoryStore";
import { memoryMessages } from "./messages";

/**
 * Files facts under another subject: one version-checked write each, who saved a fact and when kept (`at` orders the
 * launch), the text as it is. A fact changed on the disk meanwhile is left as it is and counted. One toast says it,
 * with one Undo that puts every moved fact back under its own subject, from the version this move wrote. Renaming a
 * subject is moving all its facts; naming it as another merges the two. Answers how many moved.
 */
export async function moveFacts(projectId: string, facts: readonly Fact[], to: string): Promise<number> {
  const t = messages(memoryMessages).learned;
  const about = aboutOf(to);
  const moved: { fact: Fact; version: string }[] = [];
  let conflicts = 0;
  try {
    for (const fact of facts) {
      if (aboutOf(fact.about) === about) continue;
      const written = await memoryWriteFact(projectId, fact.name, { by: fact.by, at: fact.at, about, text: fact.text }, fact.version);
      if (written.status === "saved") moved.push({ fact, version: written.version });
      else conflicts++;
    }
  } catch (failure) {
    toastError(t.moveFailed, { error: failure });
  }
  memoryChanged(projectId);
  if (moved.length === 0) {
    if (conflicts > 0) toast.info(t.moveNone(conflicts), { description: t.moveNoneWhy });
    return 0;
  }
  toast.success(t.moved(moved.length, about), {
    description: conflicts > 0 ? t.moveConflicts(conflicts) : undefined,
    action: {
      label: t.undo,
      onClick: () =>
        void Promise.all(
          moved.map(({ fact, version }) => memoryWriteFact(projectId, fact.name, { by: fact.by, at: fact.at, about: fact.about, text: fact.text }, version)),
        )
          .catch((failure: unknown) => toastError(t.undoFailed, { error: failure }))
          .finally(() => memoryChanged(projectId)),
    },
  });
  return moved.length;
}
