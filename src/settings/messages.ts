import { defineMessages, plural } from "@/i18n";

/**
 * The Settings page's own words: its frame, its sections' names and what each setting does. The settings' labels
 * are the gear menu's (`shellMessages.settings`), so a setting reads the same in both places.
 */
export const settingsMessages = defineMessages({
  title: "Settings",
  close: "Close settings",
  /** The list of sections, for a screen reader. */
  sectionList: "Sections",
  /** The field over the list of sections (`./SettingsSearch`). */
  search: {
    label: "Search settings",
    results: (n: number) => plural(n, "result", "results"),
    none: (query: string) => `No setting matches “${query}”`,
    /** The row of the app's version, which shows the version as its name. */
    version: "Version",
    versionHint: "The version you have, and a check for a newer one",
  },
  /** The gear menu's way to the page. */
  allSettings: "Settings",
  sections: {
    general: "General",
    themes: "Themes",
    agents: "Agents",
    worktrees: "Worktrees",
    webAccess: "Web access",
    menus: "Menus",
    chat: "Chat",
    archive: "Archive",
  },
  /** Under a section's name, in the page's header: what the section holds. */
  descriptions: {
    general: "Closing the window, alerts, the canvas's layout, updates and help",
    themes: "The colours, the text, the background and the glass",
    agents: "How agents start, how sub-agents run and which model a task gets",
    chat: "The message field, replies, changes, the list of chats and reading aloud",
    archive: "Chats you put away. Take one out to write in it again",
    worktrees: "The folders agents and chats work in apart from yours, and which can be removed",
    webAccess: "Your chats in a browser, on this PC or another device, with the same agents as here",
    /** `key`: the function palette's own shortcut, as the app registers it. */
    menus: (key: string) => `Pin, hide and move what each ring and menu shows; what you hide stays in the search bar (${key})`,
  },
  /** A section's error, in the crash notice's words: what failed. */
  sectionScope: (section: string) => `the ${section} settings`,
  groups: {
    advanced: "Advanced",
    subagents: "Sub-agents",
    /** What selecting text does, in a chat and a terminal alike. */
    selecting: "Chats and terminals",
    /** Not "Model router" again over the switch of that name. */
    modelRouter: "Models",
    /** General's groups: each was a section of its own. */
    /** What closing the window does. */
    window: "Closing the window",
    alerts: "Alerts",
    canvas: "Canvas",
    clock: "Clock",
    updates: "Updates",
    help: "Help",
    /** Themes' second group: the colour words are written in, per palette. */
    text: "Text",
    /** Its third: what shows behind the canvas, in every palette. */
    background: "Background",
    /** Its fourth: the panes themselves. */
    glass: "Glass",
  },
  /** The app's name and version, over "Check now": what a person checking for updates has. Unknown, the name alone. */
  version: (version: string | null) => (version ? `dummyPlane ${version}` : "dummyPlane"),
  /** Under the version: whether a newer one was found by the last check. */
  versionState: (available: string | null) => (available ? `Version ${available} is available` : "No newer version found yet"),
  /** Under "Model router": the terminals and Fleets whose own switch says other than it. */
  routerApart: {
    line: (n: number, on: boolean) => plural(n, `agent keeps its own switch ${on ? "on" : "off"}`, `agents keep their own switch ${on ? "on" : "off"}`),
    follow: "Make all follow",
    done: (n: number) => plural(n, "agent follows Settings", "agents follow Settings"),
    undo: "Undo",
  },
  /** Help's row to the window of `@/commands/ShortcutsDialog`. */
  shortcuts: { label: "Keyboard shortcuts", open: "Show" },
  fleetAgent: "Fleets run on",
  defaultAgent: "New agents run on",
  /** Agents › Advanced: a row per tool, with what is that tool's alone. */
  tools: {
    heading: "Tools on this PC",
    installed: "Installed",
    notInstalled: "Not installed",
    signedIn: "Signed in",
    signedOut: "Not signed in",
    ownModels: "Its own models",
    ownOff: "Off: it follows the models above",
    ownOn: "Chosen below, for this tool alone",
    followsNow: (tool: string) => `${tool} follows the models above`,
    undo: "Undo",
  },
  /** The first choice, and the one a fresh install has: no CLI is fixed. */
  defaultLast: "The one you started last",
  /** On the row of a CLI that is not on this PC: greyed, and why. */
  defaultNotInstalled: "Not installed",
  /** Under "New agents run on": the preset a new terminal starts from is the repo's, set with its own picker. */
  presetsPointer: "The preset new agents start from is set per project in",
  presetsPointerLink: "Library › Presets",
  /** The switch of `@/app/selectCopySetting`. */
  copyOnSelect: "Copy selected text",
  /** "Check deletes in Codex terminals": the line in front, its button, and what is behind it, a paragraph each. */
  codexGuard: {
    front: "These terminals cannot ask you, so dummyPlane refuses commands that delete a folder outside the agent's own. It does not check single files, nor see what a script or program does once it runs.",
    more: "What it refuses and what it misses",
    rules:
      "Codex cannot ask you, so dummyPlane refuses to delete folders outside the agent's own, and to open a program to type into; the agent gives you the command to run yourself.\n\nWhat a script, inline code or a program does once it runs is not seen, nor is what is typed into one left open. A single file named in full is not checked. A Codex you started by hand, or one dummyPlane has not yet seen take the check, may run unchecked: its card says so.\n\nEach command waits for the check: a fraction of a second, some seconds on a busy PC. Counts from a Codex terminal's next start.",
  },
  keepRunning: {
    label: "Keep running when closed",
    hint: "Agents and browsers go on; its icon by the clock opens it",
    signIn: "Start when you sign in to Windows",
    signInHint: {
      off: "With no window, and only its icon by the clock",
      on: "With no window, and only its icon by the clock",
      offInWindows: "Turned off in Windows: see Startup apps in Task Manager",
      otherCopy: "Another copy of dummyPlane already does",
      unavailable: "",
    },
  },
  hints: {
    copyOnSelect: "Text you select with the mouse is copied when you let go",
    defaultAgent: "Used by New agent, the ring and the ＋ menu",
    theme: "The canvas, the panels and the terminals follow it",
    fleetAgent: "Every agent the Fleet starts runs on it too",
    subagentTerminals: "On: you can type to each one. Off: you only watch",
    maxSpawned: "How many sub-agents run at once, across all agents",
    stopFinished: "A finished sub-agent stops within about a minute; its screen is kept",
    stopIdle: "After 10 minutes with nothing to do; a message wakes it",
    lowPriority: "On a busy PC, your own apps go before what agents run",
    /** The same where a change does not reach the agents that run (macOS, Linux). */
    lowPriorityNextStart: "Your own apps go before what agents run, from their next start",
    modelRouter: "Harder tasks get a stronger model, by the levels below",
    nativeNotifications: "When an agent asks or finishes while dummyPlane is in the background",
    followWaiting: "The view moves to an agent that starts waiting for you",
    finishAlerts: "Tells you when an agent you started finishes",
    cornerWidget: "While minimized, a corner window lists who waits and what is unread",
    autoArrange: "Tidies after each node opens or closes, moving what you placed",
    arrangeLayout: "The shape Arrange, a group's Arrange and Auto-arrange give the canvas",
    autoUpdates: "Looks at the start, then every 6 hours",
    help: "What dummyPlane sees here, and logs for a report",
    textApp: "The quieter text follows it. Each theme keeps its own",
    textTerminal: "What agents and shells write, in open terminals too",
    background: "Shown behind the canvas, under the frosted panes",
    blur: "Softens the picture",
    dim: "Veils the picture in the canvas colour, so the panes stay calm",
    frost: "Blurs what is behind the panes; 0 is lightest on graphics memory",
    opacity: "How much of the picture shows through the panes",
    terminalOpacity: "How much of the picture shows through a terminal",
  },
  /** The colour of the text, per palette (src/app/textColor.ts). */
  text: {
    app: "App text",
    terminal: "Terminal text",
    /** The first swatch: no colour chosen. */
    own: "The theme's own",
    names: {
      charcoal: "Charcoal",
      navy: "Navy",
      plum: "Plum",
      teal: "Teal",
      walnut: "Walnut",
      white: "White",
      cream: "Cream",
      amber: "Amber",
      mint: "Mint",
      sky: "Sky",
      lavender: "Lavender",
      rose: "Rose",
    },
    custom: "Custom color",
    reset: "Reset",
    /** The same button, for a screen reader: there is one per text. */
    resetOf: (text: string) => `Reset ${text}`,
    /** Under the swatches, when the colour picked would not read as it is. */
    moved: { darker: "Darkened to stay readable", lighter: "Lightened to stay readable" },
    /** A line of a terminal, and its quiet end, in the colours a terminal takes. */
    sample: "14 tests passed",
    sampleQuiet: "in 2.1 s",
  },
  /** The background, in every palette (src/app/ground.ts). */
  ground: {
    /** The choices, for a screen reader. */
    choices: "Background",
    names: { plain: "Plain", aurora: "Aurora", dusk: "Dusk", tide: "Tide", graphite: "Graphite", image: "Your picture" },
    preview: "How the background looks behind a pane",
    choose: "Choose picture",
    /** The same button once a picture is kept: it replaces it. */
    replace: "Replace picture",
    remove: "Remove picture",
    blur: "Blur",
    dim: "Dim",
    frost: "Frost",
    opacity: "Opacity",
    terminalOpacity: "Terminal opacity",
    /** The open dialog's title and its filter's name. */
    dialogTitle: "Choose a background picture",
    filterName: "Images",
    /** The sliders' values, in words. */
    percent: (value: number) => `${Math.round(value * 100)}%`,
    pixels: (value: number) => `${Math.round(value)} px`,
  },
  /** Under "Windows notifications" (`./sections/NotificationHealth`): whether Windows lets them through, and a test. */
  windowsNotifications: {
    /** Windows shows them. */
    ok: "Windows shows them as dummyPlane. Do not disturb holds the banners back; they wait in the notification centre.",
    /** Registered, and none has shown yet: Windows has no setting for the app until one does. */
    notYet: "Ready. None sent yet: send a test to see one.",
    /** Not read yet, or off another system than Windows. */
    unknown: "Windows did not say whether it shows them",
    disabledForApplication: "Windows has dummyPlane's notifications turned off. Turn them on in Windows Settings, System, Notifications.",
    disabledForUser: "Windows has every app's notifications turned off. Turn them on in Windows Settings, System, Notifications.",
    disabledByGroupPolicy: "Your organisation turned notifications off on this PC",
    disabledByManifest: "This build of dummyPlane cannot send notifications",
    /** Its app id is not registered: Windows takes the notifications and drops them, saying nothing. */
    unregistered: "dummyPlane is not registered with Windows, so Windows drops its notifications. Turn the switch off and on again.",
    /** The last one was refused, in Windows' words. */
    refused: (why: string) => `The last one did not go out: ${why}`,
    /** The switch is off: nothing is registered with Windows. */
    off: "Off: dummyPlane is not registered with Windows for notifications",
    test: "Send a test",
    testTitle: "dummyPlane · Test",
    testBody: "An agent that needs you shows like this",
    sent: "Sent. Nothing showed? Do not disturb may be on.",
  },
  /** Settings > Chat: one value for the canvas's cards and the Chat view (`./chatSettings.ts`, `./engineSettings.ts`). */
  chat: {
    groups: { field: "Message field", replies: "Replies", changes: "Changes", list: "Chat list", before: "Before it happens", settling: "Settling and snooze", readAloud: "Read aloud" },
    send: {
      label: "Send with",
      choices: { enter: "Enter", "mod-enter-multiline": "Ctrl+Enter for several lines", "mod-enter": "Ctrl+Enter" },
      hints: {
        enter: "Shift+Enter writes a new line; Ctrl+Enter hands a working agent the words",
        "mod-enter-multiline": "Several lines take Ctrl+Enter; Ctrl+Shift+Enter hands a working agent the words",
        "mod-enter": "Enter writes a new line; Ctrl+Shift+Enter hands a working agent the words",
      },
    },
    skills: { label: "Skills in the / menu", hint: "Lists skills after a /, beside the commands" },
    tools: { label: "Tool calls", hint: "Approvals, questions and errors always show", choices: { showAll: "Show all", hideSuccessful: "Hide successful", hideAll: "Hide all", zen: "Final answers only" } },
    width: { label: "Width", hint: "How wide messages and the message field grow in the Chat view", choices: { comfortable: "Comfortable", wide: "Wide", full: "Full" } },
    reader: { label: "Screen reader", hint: "What it hears from the open chat in the Chat view", choices: { status: "Status only", messages: "Status and messages", everything: "Everything" } },
    spaces: { label: "Hide spaces", hint: "Changes of spacing alone are left out of a diff" },
    wrap: { label: "Wrap long lines", hint: "Diffs and code break at the edge instead of scrolling" },
    files: { label: "Files start", hint: "How a diff of several files opens in the Chat view", choices: { collapsed: "Collapsed", expanded: "Expanded" } },
    pulls: { label: "Open pull requests here", hint: "In the Chat view. Off: its link opens in your browser" },
    grouped: { label: "Group by project", hint: "A folder for each project; pinned chats stay on top" },
    twoLines: { label: "Two lines in a folder", hint: "Each chat's task shows under its name" },
    combine: { label: "Combine repositories", hint: "Copies of one repository count as one project" },
    order: { label: "Project order", hint: "In the list's project picker", choices: { updated_at: "Last message", created_at: "Newest", manual: "By hand" } },
    working: { label: "Working section", hint: "Chats at work fold away until they need you" },
    rows: { label: "Rows", hint: "What a chat's row shows, and where", button: "Customize" },
    unpin: { label: "Ask before unpinning", hint: "A chat stays pinned until you say yes" },
    archive: { label: "Ask before archiving", hint: "The row's archive button takes a second press" },
    snooze: {
      label: "Snooze choices",
      edit: "Edit",
      done: "Done",
      add: "Add a choice",
      remove: (n: number) => `Remove choice ${n}`,
      when: (n: number) => `Choice ${n}`,
      amount: (n: number) => `How long, choice ${n}`,
      unit: (n: number) => `Unit of choice ${n}`,
      time: (n: number) => `Time of choice ${n}`,
      none: "None: a chat is snoozed until you wake it",
      after: "In",
      days: { today: "Today", tomorrow: "Tomorrow", monday: "Monday", tuesday: "Tuesday", wednesday: "Wednesday", thursday: "Thursday", friday: "Friday", saturday: "Saturday", sunday: "Sunday" },
      units: { minutes: "minutes", hours: "hours", days: "days" },
      /** One choice in the row's line: "in 3 hours", "Monday 09:00". */
      inTime: (amount: number, unit: "minutes" | "hours" | "days") => `in ${plural(amount, unit.slice(0, -1), unit)}`,
    },
    snoozeLimited: { label: "Snooze until limits reset", hint: "A chat out of usage waits out of the way" },
    merged: { label: "Settle merged chats", hint: "When its pull request merges or closes" },
    quiet: { label: "Settle quiet chats", hint: "New activity brings one back", never: "Never", after: (days: number) => `After ${plural(days, "day", "days")}` },
    keepPulls: { label: "Keep chats with a pull request", hint: "Quiet alone does not settle them" },
    voiceFrom: { label: "Voice from", hint: "A play button beside Copy reads a finished reply", choices: { off: "Off", system: "This PC", other: "A cloud voice" } },
    voice: { label: "Voice", hint: "One of the voices this PC has", own: "System default" },
    speed: { label: "Speed", hint: "How fast it reads", times: (n: number) => `${n}×` },
    code: { label: "Skip code blocks", hint: "Reads the words around them alone" },
    preview: { label: "Preview", hint: "Hear the voice and speed above", play: "Play", sample: "This is how a finished reply will sound" },
    notSaved: "The setting was not saved",
  },
  /** Settings > Archive (`./sections/ArchiveSection`). */
  archive: {
    none: "Nothing is archived",
    noneHint: "A chat you archive stands here, out of the list",
    reading: "Reading the archive",
    unread: "Could not read the archive",
    retry: "Try again",
    elsewhere: "Another project",
    since: (when: string) => `Archived ${when}`,
    takeOut: "Take out",
    takeOutOf: (title: string) => `Take ${title} out of the archive`,
    closeOf: (title: string) => `Close the card of ${title}`,
    deleteOf: (title: string) => `Delete ${title}`,
    deleteTitle: "Delete the chat?",
    deleteBody: "This cannot be undone",
    delete: "Delete",
    cancel: "Cancel",
    failed: "The archive was not changed",
  },
  /** Settings > General > Clock: every time the app shows (`@/i18n/format`). */
  timeFormat: { label: "Time format", hint: "For every time shown: cards, chats and notifications", choices: { locale: "System", "12-hour": "12-hour", "24-hour": "24-hour" } },
  /** Settings > General > Help: one row for every licence; the Chat view's page lists its own packages over the chat. */
  licences: {
    label: "Open-source licences",
    hint: "What dummyPlane and its Chat view are built from",
    view: "View",
    from: "From the T3 Code source, MIT. Unofficial: not affiliated with T3 Tools",
    packages: "The Chat view's packages",
  },
  /** Settings > Themes. */
  diffColours: { label: "Diff colours", hint: "Blue and orange suit eyes that do not tell red from green", choices: { "red-green": "Red and green", "blue-orange": "Blue and orange" } },
  textSize: { label: "Text size", hint: "Everything in the window grows: cards, panels and the Chat view", percent: (size: number) => `${Math.round(size * 100)}%` },
});
