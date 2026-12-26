import { defineMessages } from "@/i18n";

/** App-level texts: toasts of the about, logs, updates and settings modules, and the start-up errors. */
export const appMessages = defineMessages(
  {
    loading: "Loading…",
    hooksDown: "dummyPlane cannot see what agents are doing",
    hooksDownWhy: "Working, Waiting and Ready may be wrong. Restart dummyPlane",
    /** Claude's settings turn every hook off, which dummyPlane's agents do not follow (`@/agents/hooksNotice`). */
    hooksOn: "Hooks are on in dummyPlane's agents",
    hooksOnInChats: "Hooks are on in dummyPlane's chats",
    hooksOnWhy: {
      project: "This project's .claude settings turn them off, but the delete guard needs them",
      user: "Your own ~/.claude settings turn them off: chats turn them on for the delete guard, terminals keep them off",
    },
    aboutDescription: "A local, open source canvas for agents",
    logsFailed: "Could not open the logs folder",
    dataFailed: "Could not open the data folder",
    /** The first close with "Keep running when closed" on, and what could not be done of it. */
    keepRunning: {
      title: "dummyPlane keeps running",
      description: "Your agents and paired browsers go on. To open it again or to quit, use its icon by the Windows clock.",
      close: "Close the window",
      quit: "Quit",
      notHidden: "The window was not closed",
      notQuit: "dummyPlane did not quit",
    },
    settingNotSaved: "Could not save the setting",
    /** The background: a picture the user chose that was refused (not an image, too large, unreadable). */
    groundImportFailed: "Could not set the background",
    /** A setting already applied on screen, whose saving failed. */
    settingForNow: "It applies until dummyPlane restarts",
    /** Beside the pointer once text selected with the mouse is copied (`@/lib/selectCopy`). */
    copied: "Copied",
    upToDate: "dummyPlane is up to date",
    updateCheckFailed: "Could not check for updates",
    updateCheckNext: "Try again once you are online",
    updateWaitsForSave: "Update on hold",
    updateWaitsForSaveNext: "Save your changes, then start it again",
    /**
     * A saved list that could not be read was started again, and a write has replaced it: said once, with where its
     * old text is kept (`resetNotice`). One line for each list the stores keep, by what the user knows it as.
     */
    resetList: {
      loops: "Your loops were unreadable",
      presets: "Your team presets were unreadable",
      history: "A project's command history was unreadable",
      folders: "A project's recent folders were unreadable",
      notifications: "Your notification history was unreadable",
      order: "A project's tab order was unreadable",
      levels: "Your model router levels were unreadable",
      /** A setting that is no list: its key goes to the log, never to the person. */
      other: "A saved setting was unreadable",
      /** A list that was read in part: its damaged entries, or a version this one does not know, were left out. Not the notification history, whose old entries go on purpose. */
      some: {
        loops: "Some of your loops were unreadable",
        presets: "Some team presets were unreadable",
        history: "Part of a command history was unreadable",
        folders: "Some recent folders were unreadable",
        levels: "Some model router levels were unreadable",
        order: "Part of a tab order was unreadable",
      },
      // Under the title: what stands in its place, and that the old text is not lost.
      keptEmpty: "Starting empty; the old text is kept in settings",
      keptAgain: "Starting again; the old text is kept in settings",
      keptOut: "Left out; the old text is kept in settings",
    },
    /** Any failed start: the start itself, or the projects it reads last. */
    startFailed: "dummyPlane could not start",
  },
);
