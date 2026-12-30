import { engineMessages } from "@/engine/messages";
import { defineMessages, plural } from "@/i18n";

/** The texts of the chat's screens (src/chat): the conversation, the message field, what waits, the engine's states. */
export const chatMessages = defineMessages({
  conversation: (name: string) => `Conversation with ${name}`,
  /** The list's rows of the agents that are no chat (t3/agentRows.ts), and what a press says in a browser. */
  otherAgents: { title: "On the canvas", chats: "Chats", elsewhere: "Runs on your PC: open it in dummyPlane there" },
  /** An agent that runs in a terminal, opened from the list (`./TerminalAgentView.tsx`). */
  terminalAgent: {
    runs: "Runs in a terminal on the canvas",
    asChat: "Open as a chat",
    showOnCanvas: "Show on canvas",
    busy: "It is being opened as a chat",
    failed: (name: string) => `${name} stays a terminal`,
  },
  empty: "Ask for anything",
  /** Under "Ask for anything", by the mode it works in (\`ModeChoice\`): what it does unasked. */
  emptyHint: {
    auto: "It works in this folder, and runs commands and changes files without asking",
    edits: "It works in this folder: it changes files without asking, and asks before each command",
    asks: "It works in this folder, and asks before it changes anything",
    plan: "It reads this folder and writes a plan: it changes nothing",
  },
  latest: "Latest",
  /** Find in a chat, on its card (`./find`). */
  find: {
    label: "Find in this chat",
    previous: "Previous match",
    previousHint: "Previous match · Shift+Enter",
    next: "Next match",
    nextHint: "Next match · Enter",
    close: "Close find",
    closeHint: "Close · Esc",
    none: "No matches",
    place: (at: number, all: number) => `${at} of ${all}`,
    /** The start of a long chat is with the engine: it is being read, or the engine cannot be reached. */
    reading: "Reading older messages…",
    notRead: "Older messages are not searched",
  },
  /** A long chat opens on its recent turns: the ones before them. */
  earlier: "Show earlier messages",
  closeError: "Close this message",
  /** A turn that was cut off: the button beside "Interrupted" or "Stopped", and the message it sends. */
  goOn: { button: "Continue", line: "Continue what you were doing" },
  runFailed: "The agent stopped on an error. Send a message to go on",
  /** What to do about an error that ended a turn, when the app does not know it. */
  runNext: "Send a message to try again, or pick another model under the message field first",
  /** Over an error the app knows: what to do is said under it, and may not be a message. */
  runStopped: "The agent stopped on an error",
  /** Under a message of the person's that did not reach the engine. */
  unsent: { label: "Not sent", again: "Send again", drop: "Remove", /** Sent while the engine starts. */ waits: "Goes when the engine is ready" },
  /** A step's line: what it did, then what it did it to. */
  step: {
    ran: "Ran",
    running: "Running",
    edited: "Edited",
    editing: "Editing",
    read: "Read",
    reading: "Reading",
    searched: "Searched",
    searching: "Searching",
    fetched: "Opened",
    fetching: "Opening",
    failed: "Failed",
    stopped: "Stopped",
    nothing: "Nothing more to show",
    unreadable: "Could not read this step",
    loading: "Reading…",
    noOutput: "It printed nothing",
    emptyFile: "The file is empty",
    noMatches: "Nothing matched",
    moreLines: (count: number) => `Show ${plural(count, "more line", "more lines")}`,
  },
  /** The folded steps, in one line: "Edited 2 files, ran 3 commands". */
  work: {
    thinking: "Thinking…",
    label: "Steps",
    edited: (count: number) => `edited ${plural(count, "file", "files")}`,
    ran: (count: number) => `ran ${plural(count, "command", "commands")}`,
    read: (count: number) => `read ${plural(count, "file", "files")}`,
    searched: (count: number) => (count === 1 ? "searched once" : `searched ${count} times`),
    opened: (count: number) => `opened ${plural(count, "page", "pages")}`,
    other: (count: number) => `used ${plural(count, "tool", "tools")}`,
    failed: (count: number) => `${count} failed`,
  },
  /** Beside the name of the agent that sent a message; `app` is dummyPlane's own line, told to a screen reader. */
  sender: {
    message: "sent a message",
    task: "gave this task",
    report: (status: string) => `reported: ${status}`,
    status: { done: "done", failed: "failed", blocked: "blocked" },
    /** A sub-agent of the agent's own, back with its answer. */
    answer: { done: "sub-agent, answered", failed: "sub-agent, failed" },
    app: "From dummyPlane",
    /** A message read back from a saved session that opens as dummyPlane's lines do, with no mark that it is: nobody checked. */
    claimed: (name: string | null) => (name ? `says it is from ${name}` : "says it is from dummyPlane"),
    unchecked: "Read back from a saved conversation: only its words say who wrote it",
    all: "Show all",
    less: "Show less",
    /** A long message folded to one line: what opens it, what folds it. */
    open: "Open",
    fold: "Fold",
    /** The line dummyPlane's note after a turn it stopped shows, its words to the agent behind it. */
    stopped: "dummyPlane stopped this turn",
    /** A notice's full words: what opens them. */
    more: "Show what it says",
    /** Who wrote the person's own message, beside its time. */
    you: "You",
  },
  agents: { label: "Sub-agents", running: "Working", done: "Done", failed: "Failed", untitled: "Sub-agent", /** What an opened one shows. */ task: "Asked", result: "Answered" },
  /** The chat page: what its search says of a chat whose card was closed (opening it brings the card back). */
  client: {
    closed: "Closed",
    /** In place of Delete, for a chat with a card: what the card's own Close does. */
    close: "Close",
    closeFailed: "The chat was not closed",
    /** The line a family's finished sub-agents fold into, in the page's list (`t3/finished.ts`). */
    finished: (count: number | string) => `${count} finished`,
    /** An MCP server's sign-in, pressed in the full view: done in the terminal, where Claude signs in to its servers. */
    signIn: { title: "Sign in from the terminal", next: "Press Terminal on this card, then type /mcp" },
    /** "N files changed", pressed for a turn that was undone or whose changes were not kept. */
    changesGone: { title: "The changes of that turn are gone", next: "The turn was undone, or its changes were not kept" },
  },
  /** A chat in the archive: read as it is, on its card and in the Chat view's page, with one press to take it out. */
  archived: { word: "Archived", takeOut: "Restore from the archive", failed: "The chat was not restored from the archive" },
  /** Under a reply, and over a plan. */
  copy: { reply: "Copy reply", plan: "Copy plan" },
  changed: (files: number) => `${plural(files, "file", "files")} changed`,
  plan: { label: "Plan", progress: (done: number, all: number) => `${done} of ${all}`, todo: "to do", doing: "under way", done: "done" },
  /** The plan the agent proposes in Plan only: over it, then the card that takes the person's answer (`PlanReadyCard`). */
  proposal: {
    label: "Proposed plan",
    title: "Its plan is ready",
    how: "To change it, write what to change. Going ahead ends Plan only for this chat",
    howFree: "To change it, write what to change",
    write: "Change it",
    go: "Go ahead",
    goAsks: "Go ahead, ask first",
    goEdits: "Go ahead, edit files",
    /** The permission it needs was not taken: nothing was sent. */
    notYet: "Nothing was sent. Wait a moment, then press again",
  },
  /** The record of a request, where it was asked. */
  request: {
    command: "Asked to run a command",
    fileChange: "Asked to change a file",
    other: "Asked for your approval",
    allowed: "Allowed",
    denied: "Denied",
    waiting: "Waiting for you",
    unanswered: "Not answered",
  },
  approval: {
    /** As the waiting chip and the notifications say it: "Wants to run a command". */
    ...engineMessages.approval,
    allow: "Allow",
    deny: "Deny",
    allowChat: "Allow for this chat",
    allowChatHint: "Not asked again for this kind of thing in this chat",
    noWords: "The agent has not said what it is for yet",
    /** Before the reason the engine gives: the CLI's rule or the agent's words, never dummyPlane's own. */
    reason: "Why:",
    cut: "Its middle is left out here: it is very long",
    endMissing: "Its end is missing: it was too long to be sent whole",
    moreBelow: "More below: scroll to read it all",
    hidden: (names: readonly string[]) => `It holds characters you cannot see: ${names.join(", ")}`,
  },
  /** What every card that waits for an answer says. */
  ask: {
    from: (name: string) => `from ${name}`,
    more: (count: number) => (count === 1 ? "1 more request waits" : `${count} more requests wait`),
    sending: "Sending…",
  },
  /** An agent that reported blocked: what it needs, and how it is answered (`BlockedCard`). */
  blocked: {
    title: "Blocked: it needs an answer to go on",
    why: "What it needs",
    write: "Write an answer",
    how: "It goes on when you send it a message",
    told: (name: string) => `It told ${name}, who may answer. A message from you answers it too`,
  },
  /** A question its last reply ends on (`AskedInTextCard`). */
  askedInText: {
    title: "Asks you",
    yes: "Yes",
    no: "No",
    write: "Write an answer",
    aside: "No answer needed",
  },
  question: {
    title: engineMessages.approval.question,
    own: "Something else",
    write: "Your answer",
    answer: "Answer",
    skip: "Skip",
    /** Of several asked at once, one is shown at a time; Skip lets them all go. */
    skipAll: "Skip all",
    skipHint: "The agent is told you did not answer, and goes on",
    next: "Next",
    back: "Back",
    place: (at: number, all: number) => `Question ${at} of ${all}`,
  },
  secret: {
    title: engineMessages.approval.secret,
    kept: "Kept by the engine, never shown in the chat or to the agent",
    readable: "The commands the agent runs can read it",
    save: "Save",
    decline: "Decline",
    failed: "It could not be saved. Try again",
    over: "The agent no longer waits for it",
  },
  /** Taking the chat back to before one of the person's messages. */
  back: {
    open: "Go back to before this message",
    title: "Go back to before this message?",
    // The Chat view's page asks the same, in these words (t3/words.mjs, the ChatOverlayHosts.tsx patch).
    whatFiles: "What came after it leaves the chat. Your words and attachments return to the field. “Put the files back too” also undoes your own edits, and deletes files made since.",
    whatStay: "What came after it leaves the chat. Your words and attachments return to the field. The files stay as they are.",
    // The Chat view's page says the same reason after its own sentences (the ChatOverlayHosts.tsx patch).
    whatShared: "What came after it leaves the chat. Your words and attachments return to the field. The files stay as they are. Another chat works in a folder around this one.",
    what: "What came after it leaves the chat. Your words and attachments return to the field.",
    shared: "Another chat works in a folder around this one",
    confirm: "Go back, keep the files",
    putBack: "Put the files back too",
    cancel: "Cancel",
    reading: "Reading what would change…",
    unread: "What would change could not be read, so the files cannot be put back",
    deletes: (count: number) => `Deletes ${plural(count, "file", "files")}:`,
    // Files git does not have that no turn made: they go if they were not there then, which the engine cannot say ahead.
    mayDelete: "May delete:",
    mayAlsoDelete: "May also delete:",
    more: (count: number) => `and ${count} more`,
    short: "There may be more than these",
    unrestored: (folders: string) => `The files of ${folders} could not be put back`,
  },
  queue: {
    label: "Waiting their turn",
    next: "Next",
    then: "Then",
    held: "On hold since you stopped the agent",
    resume: "Resume",
    steer: "Send now",
    steerHint: "Hand it to the agent now, in the work under way",
    first: "Move it to the front",
    edit: "Edit",
    remove: "Remove",
    save: "Save",
    cancel: "Cancel",
    editing: "Change the waiting message",
  },
  field: {
    label: (name: string) => `Message to ${name}`,
    placeholder: (name: string) => `Message ${name}…`,
    denies: "Sending this denies the request above",
    /** What the Chat view's field holds and a card's cannot (`./client/draftWords.ts` ELSEWHERE): a message sent from the card leaves it there. */
    elsewhere: (kinds: readonly string[]) => {
      const names: Record<string, string> = { terminal: "terminal lines", review: "review comments", page: "notes on a page", chat: "links to chats", machine: "links to PCs", reply: "the reply you quote" };
      return `Stays in the Chat view, not sent from here: ${kinds.map((kind) => names[kind] ?? kind).join(", ")}`;
    },
    send: "Send (Enter)",
    queue: "Send next, after this work (Enter)",
    steer: "Send now",
    steerHint: "Hand it to the agent in the work under way (Ctrl+Enter)",
    stop: "Stop",
    stopping: "Stopping…",
    model: "Model",
    modelHint: "For its next turns",
    /** The same while the chat works: what runs, and what waits its turn, stay on what they were sent with. */
    modelLater: "From your next message",
    proxyModels: "From your model proxy",
    olderModels: "Older models",
    searchModels: "Search the models",
    noModel: "No model by that name",
    effort: "Effort",
    effortHint: "How hard it thinks, for its next turns",
    effortLater: "How hard it thinks, from your next message",
    /** Under the effort, for a model that has them: two on or off, and a choice of sizes. */
    switches: {
      fast: { name: "Fast", does: "Answers faster, at a higher price" },
      /** `asCards`: while sub-agents open as terminals (`./switchWords.ts`). */
      ultracode: { name: "Ultracode", does: "Splits big tasks among many agents", asCards: "Asks it to split big tasks among sub-agents, each on its own card. Uses far more tokens" },
      /** The button says one of the two names. */
      thinking: { name: "Thinking", off: "No thinking", does: "Thinks before it answers. Slower, and better at hard tasks" },
      contextWindow: { name: "Context window", does: "How much of the chat it holds at once" },
    },
    reconnecting: "Reconnecting… what you write is kept",
    /** The engine did not start: the reason stands above, with its Try again. */
    kept: "What you write is kept",
  },
  /** The list over the field once a message starts with a slash. */
  commands: {
    label: "Commands and skills",
    skills: "Skills",
    files: "Files",
    skill: "Skill",
    folder: "Folder",
    searching: "Looking for files…",
    filesFailed: "The files could not be searched. A path typed by hand still works.",
    loading: "Reading this chat's commands…",
    failed: "The commands could not be read. One typed by hand still runs.",
  },
  /** What was picked for the chat and is not here: it waits for the person rather than go on without it unsaid. */
  refusal: {
    title: "This chat waits: something picked for it is missing",
    /** All of it is here, and it cannot be used: the reason stands under it. */
    unusable: "This chat waits: what was picked for it cannot be used",
    kinds: { skill: "Skill", plugin: "Plugin", mcpServer: "Server", subagent: "Sub-agent" },
    notHere: "Not installed on this PC",
    goOn: (count: number) => (count === 1 ? "Go on without it" : "Go on without them"),
    again: "Try again",
    /** A press that changed nothing. */
    missing: "Still missing",
    later: "Not now: the chat is at work, or not connected",
  },
  /** How far a chat goes without asking. Each line is one thing it does, or does not. */
  mode: {
    label: "Permissions",
    hint: "What it does without asking",
    /** Beside a looser mode than the one it works in: a stricter one counts at once. */
    later: "From its next turn",
    then: (now: string, next: string) => `${now}, then ${next} from its next turn`,
    names: { auto: "Auto", edits: "Edit files", asks: "Ask first", plan: "Plan only" },
    does: {
      auto: [
        "Runs commands and changes files",
        "Still asks to delete outside its folder, to write on GitHub or Linear, and to overwrite or delete a pushed branch",
        "Does not notice files being sent out",
      ],
      edits: ["Changes files in its folder, asks before each command"],
      asks: ["Asks before each edit and command"],
      plan: ["Reads and writes a plan, changes nothing"],
    },
    failed: "Could not change its permissions",
    /** On the page's new chat, for a mode looser than its project's Default preset gives. */
    presetAsks: "This project's Default preset asks more than that",
    /** In a paired browser, for a mode looser than the chat's. */
    onPc: "Let it do more without asking from dummyPlane on your PC",
  },
  files: {
    label: "Attached files",
    add: "Attach files",
    share: (percent: number) => `${percent} %`,
    remove: (name: string) => `Remove ${name}`,
    retry: (name: string) => `Send ${name} again`,
    /** A file dropped while the engine is away. */
    away: "The engine cannot be reached: drop the file again once it is back",
    uploading: "Wait for the files to be sent",
    failed: "Remove or send again the file that failed",
    /** A sent picture's button: it opens large. */
    open: (name: string) => `Open ${name}`,
    /** A file only named by a saved conversation: a press shows the line that names it. */
    line: (name: string) => `${name}: show its line`,
  },
  /** Errors the chat knows, in plain words (`./plainError.ts`); the raw ones stand behind `details`. */
  plainErrors: {
    unreached: { title: "The engine cannot be reached", next: "dummyPlane keeps trying by itself. What you write is kept" },
    notFound: (cli: string) => ({ title: `${cli} was not found on this PC`, next: `Install it from the ＋ menu, or add its folder to the PATH, then restart dummyPlane` }),
    notStarted: (cli: string) => ({ title: `${cli} did not start`, next: `Send your message again. If it fails again, open ${cli} in a terminal from the ＋ menu to see what is wrong with it` }),
    notSignedIn: (cli: string) => ({ title: `${cli} is not signed in`, next: "Press Terminal on this card, type /login there, then send your message again" }),
    model: { title: "This model cannot be used with your account", next: "Pick another model under the message field, then send your message again" },
    busy: { title: "The model's service does not answer right now", next: "Wait a moment, then send your message again" },
    restoreRefused: { title: "The files could not be put back", next: "Another chat works in a folder around this one. Nothing was changed: go back and keep the files" },
    details: "Details",
    /** The same in the Chat view, which has no card around it. */
    notSignedInView: "Press Canvas, then Terminal on its card, type /login there, then send your message again",
  },
  /** A build made without the chat page (scripts/build-test-app.mjs makes it, or t3/build.mjs alone). */
  clientMissing: {
    title: "This build has no full Chat view",
    next: "The older one is shown. Build again with node scripts/build-test-app.mjs",
  },
  /** The full Chat view could not open: said in its place, the error itself under it (`./client/ChatClientWorkspace.tsx`). */
  clientFailed: {
    title: "The Chat view could not open",
    next: "Try again. If it fails again, restart dummyPlane: your chats are kept.",
  },
  link: {
    connecting: "Starting the engine…",
    getting: "Getting the engine",
    gettingHint: "Once for this PC. Your chats start when it is here.",
    share: (percent: number) => `${percent} %`,
    checking: "Checking the engine…",
    getFailed: "Could not get the engine",
    missing: "The engine is not installed",
    missingWhere: "dummyPlane looks for it at",
    failed: "The chat could not reach the engine",
    failedNext: "Try again. If it fails again, restart dummyPlane: your chats are kept.",
    retry: "Try again",
    /** Its word in the header, then what its card says in the conversation's place. */
    goneWord: "Deleted",
    gone: "This chat was deleted",
    close: "Close the card",
  },
  /** The chats' database stops the engine: gone, empty or damaged. Every chat waits on the person's answer. */
  damaged: {
    title: "Could not read your chats",
    copy: "Their database is damaged or gone. There is a copy of it, without what was said since.",
    noCopy: "Their database is damaged or gone, and there is no copy of it",
    aside: "Nothing is deleted: what was there is put aside",
    bring: (when: string) => `Bring back the copy from ${when}`,
    bringFailed: "Could not bring that copy back",
    begin: "Begin with no chats",
    beginAsk: "Begin with no chats?",
    beginCopy: (when: string) => `Your chats leave the app, those of the copy from ${when} too. Their database and its copies are put aside, not deleted.`,
    beginNone: "Your chats leave the app. Their database is put aside, not deleted.",
    beginFailed: "Could not begin with no chats",
    cancel: "Cancel",
  },
  /** What stands beside the conversation in the chat view: its button, and its head. */
  beside: {
    changes: "Changes",
    pulls: "Pull requests",
    browser: "Browser",
    close: "Close",
    loading: "Opening…",
  },
  view: {
    /** The slot beside the conversation: its left edge is dragged to widen or narrow it. */
    resizeSide: "Resize the panel beside the chat",
    /** The list of chats' right edge, dragged to widen or narrow the list. */
    resizeList: "Resize the chat list",
    showOnCanvas: "Show on canvas",
    openChat: "Open in the chat view",
    switch: "View",
    canvas: "Canvas",
    chat: "Chat",
    stepStates: { a_venir: "to do", en_cours: "under way", fait: "done", echec: "failed" },
  },
});
