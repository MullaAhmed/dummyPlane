import { call } from "@/ipc/invoke";
import type { Brought, Chosen, Copied, ExportPreview, FolderWaits, ImportLook, ItemRef, LibraryItem, Own, SetupOrigin, SetupPlace, SetupText, SetupWaiting, ShareOutcome, SharePreview } from "./types";

/*
 * The Library through Rust's `commands/library.rs`, and what waits through `commands/approval.rs`. Only the user's own
 * screens call these: no agent tool may reach this file (`reach.test.ts`). Nothing here approves anything: `./approve.ts`
 * does.
 */

/** Every item of the project's Library, by kind then key. `configDir`: the account whose plugins count; none: the default. */
export const listLibrary = (projectId: string, configDir?: string) => call<LibraryItem[]>("library_list", { projectId, configDir: configDir ?? null });

/** What sharing `own` would write, and what is said about it. Nothing is written. */
export const previewShare = (projectId: string, own: Own) => call<SharePreview>("library_share_preview", { projectId, own });

/** Writes `own` into the Library. `expected`: the `fileDigest` of the item it replaces; null for a new one. */
export const shareItem = (projectId: string, own: Own, expected: string | null) => call<ShareOutcome>("library_share", { projectId, own, expected });

/** Deletes a shared preset's, fleet type's or plugin's file if it is still the one that was read; false: it changed. */
export const unshareItem = (projectId: string, { kind, key }: ItemRef, expected: string) => call<boolean>("library_unshare", { projectId, kind, key, expected });

/** What an export would hold. Nothing is written. */
export const previewExport = (projectId: string, chosen: Chosen) => call<ExportPreview>("library_export_preview", { projectId, chosen });

/** Writes an export to `path`, a `.json` file the user picked; nothing is written when the answer's notes refuse something. */
export const writeExport = (projectId: string, chosen: Chosen, path: string) => call<ExportPreview>("library_export", { projectId, chosen, path });

/** What the export at `path` would bring in. Nothing is written. */
export const lookAtImport = (projectId: string, path: string) => call<ImportLook>("library_import_look", { projectId, path });

/** Writes the chosen items of the export that was shown (`digest`). They wait for the user like any file somebody else wrote. */
export const bringIn = (projectId: string, path: string, digest: string, chosen: readonly ItemRef[]) => call<Brought>("library_import", { projectId, path, digest, chosen });

/** A shared preset or fleet type as the user approved it; null when that version (`fingerprint`) is not there, or not approved. */
export const approvedCopy = (projectId: string, { kind, key }: ItemRef, fingerprint: string, configDir?: string) => call<Copied | null>("library_copy", { projectId, item: { kind, key }, fingerprint, configDir: configDir ?? null });

/** What waits in a folder of the project, and whether a start there asks. */
export const setupWaiting = (projectId: string, { folder, program }: SetupPlace = {}) => call<SetupWaiting>("library_waiting", { projectId, folder: folder ?? null, program: program ?? null });

/** The folders of the project in which something waits, its own first, with the agents that run in each. */
export const setupWaitingFolders = (projectId: string) => call<FolderWaits[]>("library_waiting_folders", { projectId });

/** How many of the project's approvals the user gave by a press: none, and there is nothing to take back. */
export const approvedCount = (projectId: string) => call<number>("library_approved", { projectId });

/** All that approving would approve, each file or setting as it was and as it is: of one thing that waits, or of an item of the Library (its id) with all it names. */
export const setupTexts = (projectId: string, folder: string | undefined, id: string) => call<SetupText[]>("library_texts", { projectId, folder: folder ?? null, id });

/** The commit that brought some files. Slower than the list: ask for it once the list shows. */
export const setupOrigin = (projectId: string, folder: string | undefined, paths: readonly string[]) => call<SetupOrigin>("library_origin", { projectId, folder: folder ?? null, paths });
