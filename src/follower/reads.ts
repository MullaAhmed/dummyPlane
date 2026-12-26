/**
 * All a follower may ask of the PC: what only reads. The door on the PC has its own list, and refuses the rest whatever a page
 * sends (src-tauri/src/chat_client/app_bridge); this one keeps the page from ever asking, so that a part shared with the
 * window that would save, start or answer something does nothing here, and says so in the console. A command is added
 * here only when it changes nothing: `acts.test.ts` holds every other command of the app to a refusal.
 */
export const READS: ReadonlySet<string> = new Set([
  "get_setting",
  // A project's files, its memory and its notes
  "studio_tree",
  "studio_read",
  "memory_instructions",
  "memory_learned",
  "notes_all",
  // What changed in a folder
  "review_changes",
  "review_file_diff",
  "review_default_base",
]);

/** The keys of the settings a follower reads: how the interface looks, and nothing of what it does. */
export const SETTING_KEYS: ReadonlySet<string> = new Set(["ui.theme", "ui.textColor", "ui.ground"]);
