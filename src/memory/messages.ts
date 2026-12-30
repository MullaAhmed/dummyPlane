import { defineMessages, plural } from "@/i18n";

const count = (value: number) => value.toLocaleString("en-US");

export const memoryMessages = defineMessages({
  title: "Memory",
  openFailed: "Could not open the memory",
  views: { overview: "Overview", instructions: "Instructions", learned: "Learned", notes: "Notes" },
  viewsLabel: "What the memory holds",
  overview: {
    title: "What a new agent starts with",
    /** The launch in one sentence: `launch` of `facts` learned facts are read with the instructions. */
    lead: (launch: number, facts: number) =>
      facts === 0
        ? "Every new agent of this project reads your instructions when it starts. Notes, and the facts agents will learn, it reads with the memory tool when it needs them."
        : `Every new agent of this project reads your instructions and the newest ${launch === facts ? plural(facts, "learned fact", "learned facts") : `${count(launch)} of ${plural(facts, "learned fact", "learned facts")}`} when it starts. The rest, and the notes, it reads with the memory tool when it needs them.`,
    reading: "Reading the memory…",
    readFailed: "Could not read the memory",
    readNext: "Check that .dummyplane can be read, then try again",
    retry: "Try again",
    /** In the place of a part's figures, and of the facts read at the start; what went wrong is said once, over them. */
    notRead: "Could not be read",
    instructions: {
      what: "Your rules for every agent, here and in all projects",
      figure: (used: number, cap: number) => `${count(used)} of ${count(cap)} characters`,
      /** Past the budget: how long they are, then what a launch reads of them. */
      overFigure: (used: number) => `${count(used)} characters`,
      over: (cap: number) => `A new agent reads up to the first ${count(cap)}`,
      none: "None written",
    },
    learned: {
      what: "Facts agents saved while working here",
      figure: (facts: number, subjects: number) => `${plural(facts, "fact", "facts")} in ${plural(subjects, "subject", "subjects")}`,
      launch: (launch: number) => `${count(launch)} read at the start`,
      none: "Nothing learned yet",
      fresh: (facts: number) => `${count(facts)} new`,
    },
    notes: {
      what: "The project's Markdown notes, read on request",
      figure: (notes: number) => plural(notes, "note", "notes"),
      none: "No notes yet",
    },
    /** The facts a launch lists, by name: the same lines an agent gets. */
    launchTitle: "Read at the start",
    launchRule: "The newest facts, up to 20 or 6,000 characters",
    launchNone: "No fact yet: agents save one with remember",
    open: (view: string) => `Open ${view}`,
  },
  instructions: {
    intro: "What every agent of this project follows. A new agent reads them when it starts, every project's first; one already running reads a change the next time it looks at the memory.",
    project: {
      title: "This project",
      where: "Kept in .dummyplane/memory/instructions.md: commit it to share it",
      label: "Instructions for this project",
      placeholder: "Never touch the release workflow\nAsk before a migration\nSearches go to the cheapest model, design to the strongest",
    },
    global: {
      title: "Every project",
      where: "Kept on this PC by dummyPlane, for all your projects",
      label: "Instructions for every project",
      placeholder: "Answer in short sentences\nNever push without asking",
    },
    modesLabel: (scope: string) => `How ${scope} is shown`,
    edit: "Edit",
    preview: "Preview",
    emptyPreview: "Nothing written yet",
    reading: "Reading the instructions…",
    saving: "Saving…",
    saved: "Saved",
    unsaved: "Unsaved changes",
    save: "Save",
    /** The two scopes together, over both fields: every project's is read first. */
    budget: (used: number, cap: number) => `${count(used)} of ${count(cap)} characters read at the start, every project's first`,
    /** Under a field: how much of its own text a launch reads. */
    whole: (length: number) => `${count(length)} ${length === 1 ? "character" : "characters"}, read whole at the start`,
    cut: (length: number, read: number) => `${count(length)} characters: a new agent reads up to the first ${count(read)}, cut at a paragraph, the rest on request`,
    left: (length: number) => `${count(length)} characters: every project's take all of it, so these are read on request only`,
    empty: "Empty",
    readFailed: "Could not read the instructions",
    readNext: "Check that .dummyplane/memory can be read, then open the tab again",
    saveFailed: "Could not save the instructions",
    saveNext: "Check that .dummyplane/memory can be written, then save again",
    globalSaveNext: "Your text is still in the field: save again",
    changedOnDisk: "instructions.md changed on the disk since you opened it",
    changedNext: "Nothing was saved. Load the disk's text, or keep yours over it",
    loadDisk: "Load the disk's",
    keepMine: "Keep mine",
  },
  learned: {
    searchLabel: "Search what agents learned",
    searchPlaceholder: (facts: number) => `Search ${plural(facts, "fact", "facts")}`,
    refresh: "Refresh",
    reading: "Reading what agents learned…",
    readFailed: "Could not read what agents learned",
    readNext: "Check that .dummyplane/memory/learned can be read, then refresh",
    emptyTitle: "Nothing learned yet",
    empty: "Agents save here what the next one would have to find again: a broken tool and the way round it, what ran faster, a trap in the tests. Each new agent starts with the newest.",
    toInstructions: "Write instructions",
    noResult: "No fact matches",
    subjectsLabel: "Subjects",
    all: "All subjects",
    subjectLabel: "Subject",
    /** The bar's figures: what the list holds now. */
    shown: (facts: number) => plural(facts, "fact", "facts"),
    sortLabel: "Order",
    newest: "Newest",
    oldest: "Oldest",
    launch: {
      title: "Read at the start",
      rule: "Every new agent starts with these: the newest, up to 20 facts or 6,000 characters",
    },
    onRequest: {
      title: "On request",
      rule: "Agents read these when they call the memory tool",
    },
    /** A fact with neither author nor date: a file a person wrote. */
    byHand: "Written by hand",
    /** After the day, in the quieter ink: a fact this old may no longer be true. */
    old: (days: number) => `${days} days old`,
    fresh: "New since you last looked",
    more: "Show all",
    less: "Show less",
    edit: (name: string) => `Edit the fact ${name}`,
    move: (name: string) => `Move the fact ${name}`,
    remove: (name: string) => `Delete the fact ${name}`,
    moveTo: "Move to",
    newSubject: "New subject",
    textLabel: "The fact",
    aboutLabel: "Subject",
    aboutPlaceholder: "tooling, tests, routing…",
    save: "Save",
    cancel: "Cancel",
    emptyText: "A fact needs its text",
    tooLong: (length: number, max: number) => `${count(length)} characters: a fact holds ${count(max)} at most`,
    saveFailed: "Could not save the fact",
    changedSince: "This fact changed on the disk meanwhile: nothing was saved. Save again to replace it, or Cancel to read it",
    removed: "Fact deleted",
    undo: "Undo",
    removeFailed: "Could not delete the fact",
    undoFailed: "Could not put the fact back",
    subjectMenu: (about: string) => `Subject ${about}`,
    rename: "Rename",
    renameLabel: (about: string) => `New name for ${about}`,
    mergeInto: (about: string, facts: number) => `Merges into ${about}, which holds ${plural(facts, "fact", "facts")}`,
    /** A move's toast: how many facts went where. */
    moved: (facts: number, about: string) => `${facts === 1 ? "Fact" : `${count(facts)} facts`} moved to ${about}`,
    moveConflicts: (facts: number) => (facts === 1 ? "1 changed on disk, left as it was" : `${count(facts)} changed on disk, left as they were`),
    /** A move that changed nothing. */
    moveNone: (facts: number) => (facts === 1 ? "1 fact left as it was" : `${count(facts)} facts left as they were`),
    moveNoneWhy: "Changed on disk meanwhile",
    moveFailed: "Could not move the facts",
    /** The files that are no facts, under the list. */
    skipped: (files: number) => `${plural(files, "file not shown", "files not shown")}: binary, too big or past the limit`,
    total: (facts: number, max: number) => `${count(facts)} of ${count(max)} facts`,
    where: "Kept in .dummyplane/memory/learned, one file a fact",
  },
  /** Settings > Agents, under the models: where routing is steered in words. */
  pointer: {
    label: "Guidance in words",
    line: "Say which model or agent to use for what, as an instruction: agents read it before they hand work out",
    noProject: "Open a project to write it: instructions are kept in its Memory tab",
    open: "Open Memory",
  },
});
