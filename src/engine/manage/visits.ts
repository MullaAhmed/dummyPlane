/*
 * Code from upstream v0.1.16, packages/client-runtime/src/state/threadVisits.ts, rewritten for dummyPlane.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import type { ListChat } from "./chat";
import { wokeAt } from "./status";

export const VISIT_THROTTLE_MS = 60_000;
export const VISIT_RETRY_MS = 10_000;
const VISIT_RETRY_MAX_MS = 10 * 60_000;

export interface VisitDeps {
  chat: () => ListChat | undefined;
  subscribe: (listener: () => void) => () => void;
  send: (visit: { visitedAt: string; opened?: true }) => Promise<void>;
}

/** While the chat is in sight: tells the engine it was seen, seldom. Returns what stops it. */
export function watchVisit(deps: VisitDeps): () => void {
  // What the engine was told last: how far the chat was seen, and when. Null until the open.
  let told: { visitedAt: string; at: number } | null = null;
  let retryAt = 0;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let over = false;

  const later = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(look, ms);
  };

  const look = () => {
    clearTimeout(timer);
    const chat = deps.chat();
    if (over || !chat) return;
    const now = Date.now();
    // A wait longer than any set here is the PC's clock set back: it is over.
    if (now < retryAt && retryAt - now <= VISIT_RETRY_MAX_MS) return later(retryAt - now);
    const woke = wokeAt(chat, new Date(now).toISOString());
    const visitedAt = woke && Date.parse(woke) > Date.parse(chat.updatedAt) ? woke : chat.updatedAt;
    if (told) {
      const seen = Date.parse(told.visitedAt);
      // Nothing new: a chat marked unread while open stays so.
      if (!(Date.parse(visitedAt) > seen)) return;
      // A finished reply and a wake go at once, a streaming reply's news once a minute.
      const news = [chat.runCompletedAt, woke].some((moment) => moment !== null && Date.parse(moment) > seen);
      const wait = told.at + VISIT_THROTTLE_MS - now;
      if (!news && wait > 0 && wait <= VISIT_THROTTLE_MS) return later(wait);
    }
    const before = told;
    told = { visitedAt, at: now };
    deps.send({ visitedAt, ...(before ? {} : { opened: true as const }) }).then(
      () => void (failures = 0),
      () => {
        if (over) return;
        told = before;
        // Longer each time: a visit the engine keeps refusing must not be asked every ten seconds for good.
        const wait = Math.min(VISIT_RETRY_MS * 2 ** failures++, VISIT_RETRY_MAX_MS);
        retryAt = Date.now() + wait;
        later(wait);
      },
    );
  };

  const unhear = deps.subscribe(look);
  look();
  return () => {
    over = true;
    clearTimeout(timer);
    unhear();
  };
}
