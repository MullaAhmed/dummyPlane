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
  /** The gear menu's way to the page. */
  allSettings: "All settings…",
  sections: {
    general: "General",
    themes: "Themes",
    agents: "Agents",
    agentPresets: "Agent presets",
    fleets: "Fleet types",
    skills: "Skills",
    plugins: "Plugins",
    library: "Library",
    worktrees: "Worktrees",
    webAccess: "Web access",
    menus: "Menus",
  },
  /** Under a section's name, in the page's header: what the section holds. */
  descriptions: {
    general: "Closing the window, alerts, the canvas's layout, updates and help",
    themes: "The colours, the text, the background and the glass",
    agents: "How agents start, how sub-agents run and which model a task gets",
    agentPresets: "Model, skills, plugins, MCP servers and instructions for one kind of agent",
    fleets: "Lanes of agents, their phases and gates, for one kind of mission, in this project",
    skills: "Procedures for one kind of work, for the agents of this project",
    plugins: "Skills, sub-agents, MCP servers and hooks, packed together. An MCP server for one kind of agent is added in its preset",
    library: "Plugins, skills, presets and fleet types in this project's files, for everyone on it",
    worktrees: "The folders agents and chats work in apart from yours, and which can be removed",
    webAccess: "Your chats in a browser, on this PC or another device, with the same agents as here",
    /** `key`: the function palette's own shortcut, as the app registers it. */
    menus: (key: string) => `Pin, hide and move what each ring and menu shows; what you hide stays in the search bar (${key})`,
  },
  /** A section's error, in the crash notice's words: what failed. */
  sectionScope: (section: string) => `the ${section} settings`,
  groups: {
    launch: "Start",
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
    updates: "Updates",
    help: "Help",
    licences: "Open-source licences",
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
  fleetAgent: "Fleet agent",
  /** The same choice in one line, beside the Fleets section's tabs. */
  fleetAgentInline: "Fleets run on",
  defaultAgent: "Default agent",
  /** The first choice, and the one a fresh install has: no CLI is fixed. */
  defaultLast: "The one you started last",
  /** On the row of a CLI that is not on this PC: greyed, and why. */
  defaultNotInstalled: "Not installed",
  /** Under Default agent: the preset a new terminal starts from is the repo's, set with its own picker. */
  presetsPointer: "The preset new agents start from is set per project in",
  presetsPointerLink: "Agent presets",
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
    licences: "From the T3 Code source, MIT. Unofficial: not affiliated with T3 Tools",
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
    choose: "Choose image…",
    /** The same button once a picture is kept: it replaces it. */
    replace: "Choose another…",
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
  /** General's last group: the engine that runs the chats, and removing it. Not `engine`: a chat's card keeps one under that name. */
  chatEngine: {
    group: "Chats",
    label: "Chat engine",
    hint: "The program that runs your chats. Downloaded once, about 200 MB.",
    /** No engine on this PC. */
    goneHint: "The program that runs your chats. Downloaded with the first chat.",
    open: "Remove…",
    title: "Remove the engine?",
    goes: "Its programs and its browser are removed from this PC",
    stays: "Your chats and boards, your settings and saved sign-ins stay",
    next: "The next chat downloads it again, about 200 MB",
    cancel: "Cancel",
    close: "Close",
    remove: "Remove",
    removing: "Removing…",
    nothing: "Nothing was removed",
    chats: (count: number) => (count === 1 ? "1 chat works or waits for an answer" : `${count} chats work or wait for an answer`),
    commands: "Removing the engine would end what still runs in the background:",
    unnamed: "A chat with no name",
    getting: "The engine is being downloaded",
    failed: "Could not remove the engine",
    removed: "The engine is removed",
    stayed: (folders: readonly string[]) => `These stayed, as something uses them:\n${folders.join("\n")}`,
  },
});
