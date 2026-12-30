import { defineMessages, plural } from "@/i18n";
import { clip } from "@/agents/taskSummary";

/** Texts of the palette (the catalogs' own are in catalog/messages.ts). */
export const commandsMessages = defineMessages({
    palette: {
      label: "Search",
      placeholderGoTo: "Go to an agent, a tab, a file (file:line)… (> for actions)",
      placeholderFunctions: "Search for an action",
      loading: "Loading…",
      empty: "No results",
      // Read out by a screen reader once the list settles (the visible list says it by itself).
      results: (count: number) => plural(count, "result", "results"),
      footer: "↑↓ navigate · Enter open · Esc close",
      recent: "Recent",
    },
    shortcutsWindow: {
      title: "Keyboard shortcuts",
      description: "The keys that work in dummyPlane",
      settings: "Open or close settings",
      /** The Chat view's own keys, which a press changes (`./ShortcutsChatKeys`). */
      chat: {
        title: "Chat view",
        waiting: "Its keys show once the chat engine runs",
        press: "Press the keys",
        cancel: "Esc keeps the old one",
        set: "Set a key",
        change: (label: string, key: string) => `Change ${label}, now ${key}`,
        add: (label: string) => `Set a key for ${label}`,
        reset: (label: string) => `Reset ${label}`,
        failed: "The key was not changed",
      },
    },
    closeSettings: "Close settings",
    failed: (label: string) => `Could not run “${clip(label, 30)}”`,
    failedLike: {
      "terminal.duplicate": "Could not duplicate the agent",
      "workspace.new": "Could not create the canvas",
      "workspace.close": "Could not close the tab",
      "workspace.reopen": "Could not open the canvas again",
      "workspace.delete": "Could not delete the canvas",
      "group.linkFleet": "Could not create the Fleet",
    } as Record<string, string | undefined>,
    goTo: {
      sections: { terminal: "Agents", group: "Groups", fleet: "Fleets", workspace: "Tabs", closed: "Closed canvases", project: "Projects", file: "Files" },
      // Words split on spaces: "orchestrator", the fleet's former name, still finds it.
      keywords: { group: "group", fleet: "fleet orchestrator", workspace: "canvas workspace", closed: "closed", tab: "tab" },
      members: (count: number) => plural(count, "agent", "agents"),
      linked: (count: number) => `linked to ${count}`,
      working: (count: number) => `${count} working`,
      shown: "shown",
      /** At the end of a closed canvas's line: what Enter does. */
      opensAgain: "opens it again",
      /** The last line of a search: past chats are not on a canvas, so nothing above can list them. */
      conversations: (words: string) => `Search past conversations for “${clip(words, 40)}”`,
      openFailed: "Could not open the project",
      openFileFailed: "Could not open the file",
      gone: (label: string) => `${clip(label, 30)} no longer exists`,
      unreadable: (name: string) => `Tab ${clip(name, 24)} is unreadable`,
      atLine: (line: number) => `line ${line}`,
    },
  });
