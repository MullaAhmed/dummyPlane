import { defineMessages } from "@/i18n";

/** The texts of T3 thread links opened in dummyPlane (src/links). */
export const linkMessages = defineMessages({
  openFailed: "Could not open this link",
  notALink: "This is not a thread link",
  notALinkNext: "A thread link looks like https://app.t3.codes/threads/…",
  noCanvas: "Open a project's canvas first",
  /** Our engine's own thread, but the engine is not reached. */
  noEngine: "The engine could not be reached, so dummyPlane cannot tell whose thread this is",
  unknown: "dummyPlane cannot reach this thread",
  unknownNext: (environment: string) => `It belongs to a T3 Code install that is not on this PC, or not set up here (environment ${environment.slice(0, 8)}…)`,
  /** A link from outside asks to bring a conversation in: the person says yes first. */
  bringIn: {
    title: "Bring in a conversation from a link?",
    next: "A link from outside dummyPlane asks to open a conversation that is not a chat yet. It opens here, and goes through the same setup as any chat",
    yes: "Bring it in",
    no: "Not now",
  },
  home: {
    title: "A thread of your own T3 Code",
    /** Not connected yet (`./homeThread.ts`): how to connect, and the conversation picked by hand meanwhile. */
    connectTitle: "Connect T3 Code (read only)",
    connectWhy: "dummyPlane reads this thread only once you connect your T3 Code, read only. It can never change anything there",
    steps: [
      "In T3 Code, open Settings › Sharing & access",
      "Make a pairing code with Read only access",
      "Paste the code or its link here",
    ],
    pasteLabel: "Pairing code or link",
    connect: "Connect",
    connecting: "Connecting…",
    connected: "T3 Code connected, read only",
    connectFailed: "Could not connect T3 Code",
    pickTitle: "Or pick its conversation",
    pickNone: "No conversation of T3 Code found on this PC",
    readOnly: "Read only: it stays in your T3 Code",
    continue: "Continue in dummyPlane",
    continuing: "Bringing it in…",
    live: "It is running in your T3 Code: stop it there first",
    noConversation: "This thread has no saved conversation dummyPlane can carry over",
    continued: (name: string) => `${name} goes on in dummyPlane`,
    close: "Close",
    loading: "Reading the thread…",
    failed: "Could not read the thread",
  },
  palette: {
    title: "Open a link",
    hint: "Paste a T3 Code thread link",
  },
  copy: {
    t3: "Copy link",
    dummyPlane: "Copy link for agents",
    copied: "Link copied",
    copiedNext: "It opens this chat in dummyPlane, and in T3 Code where this engine is reached",
    noThread: "This chat has no thread yet",
    failed: "Could not copy the link",
  },
  scheme: {
    title: "Open T3 links with dummyPlane",
    hint: "T3 links from the browser and from Windows open in this app",
    on: "dummyPlane opens these links",
    other: "Another copy of dummyPlane opens these links",
    off: "Windows does not open these links with dummyPlane",
    take: "Open them here",
    release: "Stop",
    onlyWindows: "Only on Windows for now",
    failed: "Could not change what opens these links",
  },
  /** Settings › General › T3 links (src/settings/sections/LinksGroup.tsx). */
  settings: {
    group: "T3 links",
    home: "Your T3 Code",
    homeOff: "Not connected: its threads cannot be read here",
    homeOn: (port: number) => `Connected read only, on port ${port}`,
    disconnect: "Disconnect",
    disconnected: "T3 Code disconnected",
    revokeNext: "Revoke dummyPlane in T3 Code › Settings › Sharing & access too",
  },
});
