import { call } from "@/ipc/invoke";
import type { Approvable, Decided, SetupPlace } from "./types";

/*
 * The two decisions only the user takes of what others wrote (docs/design/library.md, "How approval works"). For a press
 * of the user's alone: `reach.test.ts` names every file that may import this one. Rust computes each fingerprint again
 * and does nothing when one is not what the user was shown.
 */

/** Each thing as it was shown. One held has no fingerprint and cannot be decided on: it is left out, the rest goes. */
const chosen = (shown: readonly Approvable[]) => shown.flatMap(({ id, fingerprint }) => (fingerprint === null ? [] : [{ id, fingerprint }]));

/** Approves what the user was shown: what waits in a folder, or an item of the Library with all it names. */
export const approve = (projectId: string, { folder, program }: SetupPlace, shown: readonly Approvable[]) =>
  call<Decided>("library_approve", { projectId, folder: folder ?? null, program: program ?? null, chosen: chosen(shown) });

/**
 * Takes back what the user approved in the project, as a whole: what they wrote and what was there on the first day
 * stay. What runs keeps what it has; the next start holds back again. How many approvals were taken.
 */
export const takeBack = (projectId: string) => call<number>("library_take_back", { projectId });

/** "Start without them": these versions are not asked about again, and stay listed as waiting. */
export const startWithout = (projectId: string, { folder, program }: SetupPlace, shown: readonly Approvable[]) =>
  call<Decided>("library_start_without", { projectId, folder: folder ?? null, program: program ?? null, chosen: chosen(shown) });
