import type { Ignored, Offer, Offers, Reason } from "../ipc";
import { worktreesMessages as t } from "./messages";

/** What the app answers for every worktree while the engine's list of chats is not read (src-tauri, worktrees/offer.rs). */
export const CHATS_UNREAD = "the chats' list could not be read";

export interface WorktreesView {
  removable: Offer[];
  kept: Offer[];
  /** A reason every worktree has, for one cause outside them: said once over the list, and not again on each row. */
  forAll: string | null;
}

const same = (reason: Reason, what: string) => reason.kind === "unreadable" && reason.what === what;

export function worktreesView({ worktrees }: Offers): WorktreesView {
  const first = worktrees[0]?.reasons.find((reason) => reason.kind === "unreadable");
  const what = first?.kind === "unreadable" ? first.what : null;
  const forAll = what !== null && (what === CHATS_UNREAD || worktrees.length > 1) && worktrees.every(({ reasons }) => reasons.some((reason) => same(reason, what))) ? what : null;
  return { removable: worktrees.filter(mayGo), kept: worktrees.filter((offer) => !mayGo(offer)), forAll };
}

/** The app found nothing against it. What is picked and removed is only ever one of these. */
export const mayGo = (offer: Offer): boolean => offer.reasons.length === 0;

export function reasonWords(reason: Reason, main: string | null): string {
  const words = t.reason;
  switch (reason.kind) {
    case "inUse":
      return words.inUse(reason.by);
    case "stranger":
      return words.stranger(reason.marked);
    case "unsaved":
      return words.unsaved(reason.count);
    case "notInMain":
      return words.notInMain(reason.commits, main ?? t.theMainBranch.toLowerCase());
    case "lostCommits":
      return words.lostCommits(reason.commits);
    case "linkedFrom":
      return words.linkedFrom(reason.link);
    case "unreadable":
      return words.unreadable(reason.what);
    default:
      return words[reason.kind];
  }
}

/** Every reason a row is kept for, in words, without the one said over the whole list. */
export const keptFor = ({ reasons }: Offer, { forAll }: Pick<WorktreesView, "forAll">, main: string | null): string[] => {
  const own = reasons.filter((reason) => forAll === null || !same(reason, forAll)).map((reason) => reasonWords(reason, main));
  return own.length > 0 ? own : [t.waitsForChats];
};

/** Why a worktree may go: never "merged" for a branch nothing was committed on. */
export const mayGoFor = (offer: Offer, main: string | null): string => (offer.committed ? t.mainHasAll(main ?? t.theMainBranch) : t.neverUsed);

export interface IgnoredSplit {
  /** Moved to a safe folder first. */
  aside: Ignored[];
  copies: Ignored[];
  /** Kept aside too, and not in the list: the app cut it. */
  unlisted: number;
}

export function ignoredOf({ ignored, ignoredCount, ignoredCut }: Offer): IgnoredSplit {
  return { aside: ignored.filter(({ copy }) => !copy), copies: ignored.filter(({ copy }) => copy), unlisted: ignoredCut ? Math.max(0, ignoredCount - ignored.length) : 0 };
}

/** The folder a worktree's files are kept aside in, as the app names it. */
export const asideFolder = (keptFolder: string, name: string) => `${keptFolder.replace(/[\\/]+$/, "")}/${name}`.replace(/\\/g, "/");
