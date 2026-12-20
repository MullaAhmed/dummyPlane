/** Test helper: chats as the engine's list sends them (the fields of a row recorded from it). */
import { readChat, type ListChat } from "../manage/chat";

export const NOW = "2026-04-10T12:00:00.000Z";

export function engineRow(id: string, more: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    projectId: "project-1",
    title: id,
    branch: null,
    status: "idle",
    createdAt: "2026-04-01T09:00:00.000Z",
    updatedAt: "2026-04-01T09:00:00.000Z",
    latestRunId: null,
    latestRunRequestedAt: null,
    latestRunStartedAt: null,
    latestRunCompletedAt: null,
    activeRunId: null,
    activityRunStatus: null,
    latestUserMessageAt: null,
    latestUserAuthoredMessageAt: null,
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
    lastVisitedAt: null,
    opens: null,
    pinnedAt: null,
    pinOrderKey: null,
    activeOrderKey: null,
    settledOverride: null,
    settledAt: null,
    unsettledAt: null,
    snoozedAt: null,
    snoozedUntil: null,
    autoSettleDisabledAt: null,
    archivedAt: null,
    deletedAt: null,
    ...more,
  };
}

export function chat(id: string, more: Record<string, unknown> = {}): ListChat {
  const read = readChat(engineRow(id, more));
  if (!read) throw new Error(`a row nothing can be read of: ${id}`);
  return read;
}

export const byId = (chats: readonly ListChat[]) => Object.fromEntries(chats.map((one) => [one.id, one]));
export const ids = (chats: readonly ListChat[]) => chats.map((one) => one.id);
