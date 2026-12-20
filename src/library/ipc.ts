import { call } from "@/ipc/invoke";
import type { Chosen, ExportPreview, ItemRef, LibraryItem, Own, ShareOutcome, SharePreview } from "./types";

/*
 * The Library through Rust's `commands/library.rs`. Only the user's own screens call these: no agent tool may reach this
 * file (`reach.test.ts`).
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
