import { defineMessages } from "@/i18n";

/** The texts of a chat run by the engine (src/engine) outside its screens, whose texts are src/chat/messages.ts. */
export const engineMessages = defineMessages({
  /** A restart asked of a chat: the engine runs it, there is no process of its own to start again. */
  noProcess: "A chat runs in the engine: it has no process of its own to restart",
  placeFailed: "Could not open the chat",
  /** The message a yes to its plan sends, as the person's (`./planAnswer.ts`). */
  planTaken: "The plan is good. Go ahead with it",
  /** The Chat view's gate refused what its client asked (`./clientGate.ts`): shown in the client, as its error. */
  clientGate: {
    // N6: the guard's question is answered where the person sees whose it is.
    inDummyPlane: "Answer this in dummyPlane: it is dummyPlane's own question. Open the chat's card to answer it",
    wordless: "What it asks was not here yet. Read it, then answer again",
    noFolder: "dummyPlane could not tell which folder this chat works in",
    planOnly: "This chat only plans: change its permissions first",
    noCard: "This chat has no card on the canvas: open it there first",
    noKit: "dummyPlane could not set this chat up: try again",
    cannotStart: (why: string) => `${why} Take that out of the project's Default preset in the Library, or start the chat on the canvas and leave it out there`,
    held: "Nothing was sent: answer dummyPlane's question about this project's setup first",
    importFirst: "Open this conversation in dummyPlane first: it is set up there before it runs",
    chatsOwn: "This is a copy of one of dummyPlane's chats: that chat is opened instead",
    inTerminal: "This conversation runs in a terminal on the canvas: write to it there",
    reuse: "A chat goes on from its own card: open it there",
    deleteBound: "This chat has a card on the canvas: close it there",
    outside: "This folder is not one of this project's in dummyPlane",
    browserOff: "The browser is off for this project: turn it on in dummyPlane first",
    browserNative: "Opened in dummyPlane's own browser, in this panel",
    browserNativeOnly: "dummyPlane's own browser is on: the engine's browser is not used",
    unknown: "dummyPlane could not check this: try again",
  },
  /** "Continue as chat": an old Claude terminal goes on as a chat of the engine, its conversation carried (`./continueAsChat.ts`). */
  carry: {
    action: "Continue as chat",
    done: (name: string) => `${name} goes on as a chat`,
    doneNote: "The same conversation, now a chat. Its terminal is closed",
    failed: (name: string) => `Could not turn ${name} into a chat`,
    failedNext: "Its terminal goes on as it was",
    noEngine: "The engine could not be reached",
    notImported: "The engine did not find this conversation's saved file",
    stillRunning: "Its terminal did not stop in time",
    why: {
      gone: "This agent is gone",
      already: "It is a chat already",
      notClaude: "Only a Claude agent can go on as a chat",
      noSession: "It has no conversation yet: send it a first message",
      ollama: "Claude on Ollama stays a terminal for now",
      otherAccount: "It runs on another account: chats run on your default one for now",
      mission: "A Fleet itself stays a terminal for now",
      remote: "Remote Control is on: turn it off first",
      working: "It is at work: wait for it to finish, or stop it first",
      waiting: "It waits for an answer: answer it first",
      typing: "Its prompt holds text you typed: send or clear it first",
      busy: "It is being carried over already",
      starting: "It is starting: wait for it",
      live: "Its conversation is open in another running terminal: close it there first",
      chatAlready: "This conversation is open as a chat already",
      shownBy: (name: string) => `${name} has this conversation open`,
      chatsOwn: "This conversation is a chat's own: open that chat instead",
      inTerminal: (name: string) => `${name}'s terminal holds this conversation: use Continue as chat there`,
      noTranscript: "No saved conversation of that id is found on this PC",
      looser: "That chat runs looser than you may: ask the user to open it",
      canvasNotOpened: "The closed canvas it is on could not be opened again",
      onClosedCanvas: (name: string, canvas: string) => `${name} has it on the closed canvas “${canvas}”: only the user opens that canvas again`,
      held: "This conversation was brought in with another one and is not set up to run here yet: open it with Open a conversation",
    },
  },
  /** A chat's switch to its terminal view and back (`./continueAsTerminal.ts`, `./continueAsChat.ts`). */
  terminal: {
    toTerminal: "Terminal view",
    toTerminalRemote: "Terminal view with Remote Control",
    toChat: "Chat view",
    switch: "Chat or terminal view",
    chat: "Chat",
    terminal: "Terminal",
    failed: (name: string) => `${name} stays in chat view`,
    failedBack: (name: string) => `${name} stays in terminal view`,
    /** From the press on, while the hand-over waits for a process to end (`./viewSwitch.ts`): on its switch and its card. */
    going: {
      terminal: "Going to terminal view",
      chat: "Going back to chat view",
      terminalHint: "The chat's agent stops, then its terminal opens on the same conversation",
      chatHint: "The terminal ends, then the chat opens with all that was said",
    },
    noStop: "Its chat's agent did not stop in time: try again in a moment",
    inTerminal: "In terminal view",
    showOnCanvas: "Show on canvas",
    backToChat: "Back to chat view",
    /** The marker row a chat gets for what was said in its terminal view. */
    marker: (from: string, to: string, turns: number) => `Went on in terminal view, ${from} to ${to}, ${turns === 1 ? "1 turn" : `${turns} turns`}`,
    why: {
      gone: "This agent is gone",
      notChat: "It is in terminal view already",
      notClaude: "Only a chat of the default agent has a terminal view",
      busy: "It is switching views already",
      noSession: "It has said nothing yet: send it a first message",
      rewound: "It was rewound: send it a message first, then switch",
      running: "It is working: it switches once it rests",
      request: "It waits for your answer: answer it first",
      queued: "A message waits its turn: let it run first",
      background: "Work it started still runs in the background: wait for it to end",
      mission: "A mission's agents stay chats while it runs",
      decider: "The Decider stays a chat",
      ollama: "A chat on a local model has no terminal view yet",
      otherAccount: "A chat on another account has no terminal view yet",
      live: "Its conversation is open in another running terminal: close it there first",
      remoteEnds: "Remote Control ends when it goes back to chat view",
      inTerminal: "It is in terminal view: go back to chat view first",
    },
  },
  /** A step of a chat ran that dummyPlane's delete question was never asked about (`unheardCalls`). */
  unasked: "dummyPlane stopped this turn: a tool call began and its safety check was not asked about it. Look at the last step above; if it is harmless, send a message to go on. If it keeps happening, a setting of this project may be turning the check off.",
  /** Told at once to the agent that opened the stopped chat: what it hands that chat now waits. */
  unaskedParent: (name: string) =>
    `${name}'s turn was stopped by dummyPlane: a tool call of it began without dummyPlane's safety hook being asked about it. Your messages to ${name} are held, not delivered, until the user lets it go on.`,
  /**
   * Put before the next message the stopped chat is sent: the stop reads to the agent as "the user rejected" its calls
   * and "interrupted by user", which nobody did.
   */
  unaskedNote:
    "[dummyPlane] Your last turn was stopped by dummyPlane, not by the user: a tool call began without dummyPlane's safety hook being asked about it. The calls it cut read as rejected or interrupted by the user; nobody rejected them. Tell the user what you were doing, and do not run those calls again until they say to.",
  /** A line dummyPlane handed a chat that did not reach the engine: it is kept for the next try. */
  notSent: "The chat did not take the message",
  /** A message cut on its way, which the engine turned out not to have: it is back in the field, or waits in the chat. */
  notArrived: "The connection to the engine was lost, and your message did not arrive",
  /** Why a file does not go with a message. */
  /** The agent took a waiting message up while the person was changing it. */
  editKept: {
    title: "The agent took the message up before your change was saved",
    next: (name: string) => `Your change is in ${name ? `${name}'s` : "the"} message field. It is not sent`,
  },
  files: {
    empty: "The file is empty",
    tooLarge: (megabytes: number) => `A file can be ${megabytes} MB at most`,
    pictureTooLarge: (megabytes: number) => `A picture can be ${megabytes} MB at most`,
    cut: "The transfer was cut",
    notKept: "It was still going up when the app closed: attach it again",
    refused: (status: number) => `The engine refused the file (${status})`,
    notRead: "It could not be read again: attach it anew, or take it off",
  },
  /** Skills, plugins or MCP servers changed in the Edit panel, that the chat's agent could not be given. */
  choicesNotApplied: {
    title: (name: string) => `The new choices of ${name} were not applied`,
    next: "It goes on with the old ones. Try again in its Edit panel.",
  },
  /** A start made no copy of the chats' database (`engine_copy_missed`): told once until a copy is made again. */
  noCopy: {
    title: "No copy of your chats was made",
    room: "There is not enough room on the disk",
    damaged: "Their database does not read through",
    failed: "The copy could not be written",
  },
  /** The page's storage takes no more: what is typed in chats would be lost if the app closed. */
  notKept: { title: "What you type in chats is no longer kept", next: "Send or shorten your longest message: closing the app now would lose it" },
  /** Going back to a message while a turn runs. */
  stopFirst: "Stop the agent first",
  /** A change asked for while the engine is being reached again. */
  outOfReach: "The engine is out of reach for a moment: nothing was changed",
  /** The Add menu's row (src/agents/AgentMenu.tsx). */
  menu: {
    openConversation: "Open a conversation",
    openConversationHint: "Go on with an earlier one",
  },
  /** The picker of "Open a conversation" (`@/agents/ConversationPicker`). */
  picker: {
    title: "Open a conversation",
    description: "Your chats and the conversations saved on this PC. One opens on the canvas with its history.",
    search: "Search by words",
    chats: "Chats",
    sessions: "Saved conversations",
    archived: "archived",
    onCanvas: (name: string) => `on the canvas as ${name}`,
    onClosed: (canvas: string) => `on the closed canvas ${canvas}`,
    inTerminal: (name: string) => `in ${name}'s terminal`,
    reading: "Reading…",
    none: "No conversation found",
    failed: "Could not open the conversation",
    readFailed: "Could not read the conversations",
  },
  /** `/resume` in a chat (`@/engine/appCommands`), and the line its chat says after it turned to another conversation. */
  resume: {
    title: "Resume a conversation",
    description: "This chat goes on with the one you pick, with its history. The one it is on is kept.",
    failed: "This chat could not turn to that conversation",
    showCard: "Show the card",
    line: "Now on another conversation",
    earlier: "Open the earlier one",
    openFailed: "The earlier conversation could not be opened",
    commands: { resume: "Go on with an earlier conversation", config: "Open Settings", plugin: "Open the plugins", skills: "Open the skills" },
  },
  /** The engine runs once on a PC's data: another dummyPlane has it (`engine-owned:`). */
  owned: "Another dummyPlane is using the engine. Close it, then retry",
  /** Why this PC could not get the engine, which it downloads once for each version. */
  notGot: {
    offline: "This PC is offline, or cannot reach GitHub",
    refused: (status: string) => `The download was refused (${status})`,
    cut: "The download was cut",
    wrong: "What came was not the engine: it was deleted",
    room: (megabytes: string) => `There is not enough room on the disk: it needs ${megabytes} MB`,
    disk: (detail: string) => `It could not be written on the disk: ${detail}`,
  },
  /** Not the version this dummyPlane was made for (`engine-version:`). */
  version: "The engine is not the version this dummyPlane needs",
  states: {
    starting: "Starting",
    /** The engine was lost while the chat was open, and is being reached again. */
    reconnecting: "Reconnecting",
    stopping: "Stopping",
    /** The person's own Stop ended the last turn. */
    stopped: "Stopped",
    /** The last turn was cut off, and not by the person. */
    interrupted: "Interrupted",
  },
  approval: {
    fileChange: "Wants to change a file",
    command: "Wants to run a command",
    other: "Wants your approval",
    question: "Has a question",
    secret: "Asks for a secret",
    /** Allow or Deny pressed with no engine to hear it, and what is found once it is back. */
    away: "Not connected: your answer was not given. The request stays here",
    stillWaits: "Connected again: the agent still waits for your answer",
    lapsed: "Connected again: the request has lapsed, the agent no longer waits for it",
  },
});
