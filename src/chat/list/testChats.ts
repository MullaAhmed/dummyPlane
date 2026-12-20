import type { ListChat } from "@/engine/manage/chat";

export const NOW = "2026-12-20T12:00:00.000Z";
export const minutesAgo = (minutes: number) => new Date(Date.parse(NOW) - minutes * 60_000).toISOString();

/** A chat of the engine's list, at rest since an hour and seen; a test says only what differs. */
export const chat = (id: string, more: Partial<ListChat> = {}): ListChat => ({
  id,
  projectId: "p",
  title: id,
  branch: null,
  status: "completed",
  createdAt: minutesAgo(300),
  updatedAt: minutesAgo(60),
  latestRunId: `${id}-run`,
  runRequestedAt: minutesAgo(62),
  runStartedAt: minutesAgo(62),
  runCompletedAt: minutesAgo(60),
  userWroteAt: minutesAgo(62),
  messagedAt: minutesAgo(62),
  request: null,
  held: false,
  askedAt: null,
  lastVisitedAt: minutesAgo(1),
  opens: null,
  pinnedAt: null,
  pinOrderKey: null,
  activeOrderKey: null,
  activeOrderAt: null,
  settled: false,
  settledAt: null,
  unsettledAt: null,
  snoozedAt: null,
  snoozedUntil: null,
  autoSettle: true,
  archivedAt: null,
  deletedAt: null,
  tags: [],
  group: null,
  parentId: null,
  inside: false,
  delegatedFrom: null,
  ...more,
});

export const asking = (kind = "command"): Partial<ListChat> => ({ status: "running", runCompletedAt: null, runStartedAt: minutesAgo(5), request: { kind, createdAt: minutesAgo(2), blocking: true } });
