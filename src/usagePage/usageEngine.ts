import { useEffect, useState } from "react";
import { useStore } from "zustand";
import { useEngineLink } from "@/chat/beside/browser/useEngine";
import { messageOf, type EngineConnection } from "@/engine/connection";
import { ensureEngine } from "@/engine/engine";
import { engineLink } from "@/engine/link";
import { engineTrouble, retryEngine } from "@/engine/trouble";
import { answerUsageRead, type UsageRead } from "@/engine/usageRead";
import { messages } from "@/i18n";
import { engineStart } from "@/ipc/engine";
import { toastError } from "@/lib/errorToast";
import { usagePageMessages } from "./messages";
import { forgetSpending } from "./spendingStore";

/*
 * The engine as the Usage page wants it: started when it is on this PC, never downloaded, as a list of chats wants it
 * (`wantChatList`, @/engine/roster.ts). It comes with the first chat.
 */

/** The PC has no engine yet: no chat was ever opened. */
const isAbsent = (error: unknown) => /^engine-absent:/.test(messageOf(error));

/**
 * The person's answer to "Read what your agents used?", the one there is: kept by the app, and given to the engine, which
 * starts for it when it is on this PC. One that is not here yet takes the answer as it comes (`engine.ts`, `usageAccess`).
 */
export async function answerUsage(answer: UsageRead): Promise<void> {
  if (answer === "denied") forgetSpending();
  try {
    await answerUsageRead(
      answer,
      engineStart().then(() => ensureEngine()),
    );
  } catch (error) {
    if (!isAbsent(error)) toastError(messages(usagePageMessages).ask.notSaved, { error });
  }
}

export type UsageEngine =
  | { state: "connected"; connection: EngineConnection }
  /** It starts, or its link was lost a moment ago. */
  | { state: "starting" }
  | { state: "absent" }
  | { state: "failed"; error: unknown };

/** The engine while the page is on screen and `wanted`, started when it was off. `retry` is the person's Try again. */
export function useUsageEngine(wanted: boolean): { engine: UsageEngine; retry: () => void } {
  const link = useEngineLink();
  const failed = useStore(engineTrouble, (s) => s.failed);
  const [refused, setRefused] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const off = link.phase === "off";
  useEffect(() => {
    if (!wanted || !off) return;
    let over = false;
    engineStart().then(
      () => {
        if (over) return;
        setRefused(null);
        engineLink.want();
      },
      (error: unknown) => {
        if (over) return;
        console.warn("no engine to count what was used", error);
        setRefused(error);
      },
    );
    return () => {
      over = true;
    };
  }, [wanted, off, attempt]);
  const retry = () => {
    setRefused(null);
    if (off) setAttempt((n) => n + 1);
    else retryEngine();
  };
  const connection = link.phase === "connected" ? engineLink.connection : null;
  if (connection) return { engine: { state: "connected", connection }, retry };
  if ((off && refused !== null && isAbsent(refused)) || failed?.state === "missing") return { engine: { state: "absent" }, retry };
  if (off && refused !== null) return { engine: { state: "failed", error: refused }, retry };
  if (failed) return { engine: { state: "failed", error: "message" in failed ? failed.message : "reason" in failed ? failed.reason : undefined }, retry };
  return { engine: { state: "starting" }, retry };
}
