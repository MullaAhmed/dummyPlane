import { logInfo } from "@/app/log";

/**
 * How long a chat's start took, stage by stage, as a line in the app's log: a slow start can be read there afterwards.
 * One line per stage, and none for a stage quicker than `over` ms.
 */
export function logStage(nodeId: string, stage: string, began: number, over = 0): void {
  const ms = Math.round(now() - began);
  if (ms < over) return;
  logInfo(`chat ${nodeId.slice(0, 8)}: ${stage} in ${ms} ms`);
}

/** A moment to time from, in ms. */
export const now = () => (typeof performance === "undefined" ? Date.now() : performance.now());
