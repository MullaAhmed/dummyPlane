import { createStore, useStore } from "zustand";
import { confirmAction } from "@/components/confirm";
import { messages } from "@/i18n";
import { getSetting, setSetting } from "@/ipc/db";
import { geminiExtensionLinked, linkGeminiExtension } from "@/ipc/geminiExtension";
import type { TerminalPayload } from "@/nodes/types";
import { toast } from "sonner";
import { toastError } from "@/lib/errorToast";
import { AGENTS } from "./catalog";
import { geminiExtensionMessages } from "./geminiExtensionMessages";

/** The answer, kept whatever it was: the question is asked once. */
const ASKED_KEY = "gemini.extension.asked";

interface LinkState {
  /** Whether Gemini has the extension; null until read. */
  linked: boolean | null;
}

export const geminiExtensionStore = createStore<LinkState>()(() => ({ linked: null }));
export const useGeminiExtension = <T,>(selector: (state: LinkState) => T) => useStore(geminiExtensionStore, selector);

/** Reads whether Gemini has the extension now. */
export async function refreshGeminiExtension(): Promise<boolean> {
  const linked = await geminiExtensionLinked().catch(() => false);
  geminiExtensionStore.setState({ linked });
  return linked;
}

/** Links the extension (the person said yes, in the question or in Settings) and says how it went. */
export async function linkGemini(): Promise<boolean> {
  const t = messages(geminiExtensionMessages);
  const cli = AGENTS.gemini.label;
  try {
    await linkGeminiExtension();
    geminiExtensionStore.setState({ linked: true });
    toast.success(t.linked(cli), { description: t.linkedNext });
    return true;
  } catch (error) {
    toastError(t.failed(cli), { error });
    return false;
  }
}

/**
 * The one question, before a Gemini terminal a person started opens: whether to link dummyPlane's extension. Asked once
 * (the answer is kept, a no too), never for a Gemini an agent started (nobody is there to answer), and not when Gemini
 * has the extension already. A failure to read is no question: Gemini runs as it did.
 */
export async function offerGeminiExtension(payload: Pick<TerminalPayload, "agent" | "spawnedBy" | "role">): Promise<void> {
  if (payload.agent !== "gemini" || payload.spawnedBy || payload.role) return;
  try {
    if (await getSetting<boolean>(ASKED_KEY)) return;
    if (await refreshGeminiExtension()) {
      await setSetting(ASKED_KEY, true);
      return;
    }
    const t = messages(geminiExtensionMessages);
    const cli = AGENTS.gemini.label;
    const yes = await confirmAction({ title: t.title(cli), description: t.description(cli), confirm: t.confirm, cancel: t.cancel });
    await setSetting(ASKED_KEY, true);
    if (yes) await linkGemini();
  } catch (error) {
    console.warn("dummyPlane's extension was not offered", error);
  }
}
