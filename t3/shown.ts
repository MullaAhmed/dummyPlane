// Which of the page's own settings the Chat view shows: those that do something here. A row, a section or a page whose write
// the gate refuses (t3/gate.json), or whose feature is not there (the page's desktop app, its terminal, its cloud), is not
// drawn and not named by the settings' search; what dummyPlane sets itself leads to its own Settings. Read by the patches of
// settingsLayout.tsx, settingsSearch.ts, SettingsSidebarNav.tsx and _chat.settings.tsx through the bridge (`t3/bridge.ts`).

/** The page's settings pages that are drawn. */
const PAGES = ["general", "appearance", "chat", "diffs", "keybindings", "voice", "threads", "maintenance", "diagnostics", "labs", "about", "open-source-licenses", "archived"];

/** Where dummyPlane sets what one of the page's pages would: a section of its Settings (src/settings/sectionIds.ts). */
export type Place = "agents" | "themes" | "plugins" | "worktrees" | "web-access";
const ELSEWHERE: Readonly<Record<string, Place>> = {
  providers: "agents",
  tools: "plugins",
  browser: "agents",
  worktrees: "worktrees",
  connections: "web-access",
  access: "web-access",
};

/** The links at the foot of the page's settings menu, in the window's page alone: a browser has no such Settings beside it. */
export const PLACES: readonly { place: Place; label: string }[] = [
  { place: "agents", label: "Agents" },
  { place: "themes", label: "Themes" },
  { place: "plugins", label: "Plugins" },
  { place: "worktrees", label: "Worktrees" },
  { place: "web-access", label: "Web access" },
];

/** Rows and sections by the id the page gives them. */
export const HIDDEN: ReadonlySet<string> = new Set([
  // General: its toasts are the app's, the page's terminal is not served.
  "terminal-close-confirmation",
  "quit-confirmation",
  // Appearance: the app's theme is laid over the page.
  "appearance",
  "color-scheme",
  "theme",
  "setting-glass-opacity",
  "glass-opacity",
  "environment-identification",
  "terminal-font",
  // How much of a plan is used, never what is left, as dummyPlane counts it everywhere (the clientPersistenceStorage.ts patch).
  "usage-limits-show-used",
  // The effort is said by its name, as under the field of a card (./model.ts).
  "effort-display",
  // Voice: no microphone and no speech model here; the PC's own voices read aloud.
  "voice-transcription",
  "voice-transcription-destination",
  "voice-microphone",
  "microphone-test",
  "transcription-test",
  "dictation-shortcut-mode",
  "speech-language",
  "speech-dictionary",
  "speech-project-dictionary",
  "speech-post-processing",
  "speech-post-processing-model",
  "speech-correction-word",
  "speech-silence-filtering",
  "remove-filler-words",
  "speech-models",
  "speech-hardware",
  "speech-streaming",
  // Threads: the app opens the projects and sets how a chat starts; a chat that goes on by itself is its to decide.
  "new-projects",
  "add-project-starts-in",
  "ghq-clone-layout",
  "project-defaults",
  "default-model",
  "fallback-model",
  "default-permissions",
  "new-threads",
  "auto-resume-limited-threads",
  "text-generation",
  "text-generation-model",
  "prompt-suggestions",
  "thread-title-instructions",
  "response-streaming",
  // Chat: while an agent works Enter waits its turn and Ctrl+Enter goes into the work, here as on the card (the ChatComposer.tsx patch).
  "follow-ups",
  "follow-up-behavior",
  // Maintenance: the app keeps the engine, its updates and its files.
  "updates",
  "provider-update-checks",
  "continue-threads-after-server-update",
  "background",
  "background-activity",
  "keep-awake-while-agents-work",
  "storage-cleanup",
  "storage-delete-now",
  "storage-artifacts",
  "telemetry-export",
  // Labs: engine features that stay as the app set them.
  "thread-groups",
  "thread-popout-windows",
  "guest-links",
  "workflows-beta",
  "workflow-skipped-runs",
  "background-compaction-beta",
  "mcp-gateway-beta",
  "simlock-hosts",
  "worktree-fast-checkout",
  "agent-feedback",
  // About.
  "mobile-app",
  "welcome-page",
  "update-track",
  "cli-command",
]);

/** In the window the app notifies, and the page's own title is never read; a browser has only the page's. */
export const HIDDEN_IN_APP: ReadonlySet<string> = new Set(["notifications", "thread-notifications", "in-app-notifications", "screen-reader-window-title"]);

/** Shortcuts for what is not here: the page's terminal but its toggle (dummyPlane's dock), the microphone, a machine or an editor to pick, themes, a title written over a chat's name. */
const NO_COMMAND = /^(terminal\.(?!toggle$)|script\.|composer\.(dictation|host|cycleHost)$|theme\.|themeEditor\.|appearance\.|editor\.|chat\.newWithoutProject$|thread\.regenerateTitle$)/;

export const settingHidden = (id: string | undefined, inApp: boolean): boolean => {
  if (id === undefined) return false;
  if (id.startsWith("keybinding-")) return NO_COMMAND.test(id.slice("keybinding-".length));
  return HIDDEN.has(id) || (inApp && HIDDEN_IN_APP.has(id));
};

export const commandHidden = (command: string): boolean => NO_COMMAND.test(command);

const pageOf = (path: string): string | undefined => /^\/settings\/([a-z-]+)/.exec(path)?.[1];

/** Whether the page's settings page at `path` is not drawn. */
export const pageHidden = (path: string): boolean => {
  const page = pageOf(path);
  return page !== undefined && !PAGES.includes(page);
};

/** Where dummyPlane sets what the page at `path` would, if anywhere. */
export const placeOf = (path: string): { place: Place; label: string } | undefined => {
  const place = ELSEWHERE[pageOf(path) ?? ""];
  return place && PLACES.find((one) => one.place === place);
};
