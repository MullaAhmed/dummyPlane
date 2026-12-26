import { ensureEngine } from "@/engine/engine";
import { answerUsageRead } from "@/engine/usageRead";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { chatMessages } from "./messages";

/** The person's answer to the page's question on its Usage page, or the switch in Settings: written by the app (`@/engine/usageRead`). */
export async function takeUsageAnswer(answer: unknown) {
  if (answer !== "allowed" && answer !== "denied") return;
  await answerUsageRead(answer, ensureEngine()).catch((error: unknown) => toastError(messages(chatMessages).client.usageNotSaved, { error }));
}
