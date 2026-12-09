import { defineMessages } from "@/i18n";

/** Settings > Menus: the names of the menus and of their blocks, why a row cannot be hidden, what the buttons say. */
export const menusMessages = defineMessages({
  locks: {
    "terminal.stop": "Always here: the one row that stops its process",
    "group.close": "Always here: a group closes from its menu",
    "agent.install": "Always here: how another agent gets installed",
    "gear.allSettings": "Always here: the way into Settings",
  },
  /** The menus, in the list at the left. */
  menus: {
    "menu.terminal": "Terminal ⋯",
    "menu.fleet": "Fleet ⋯",
    "menu.group": "Group menu",
    "menu.add": "Add to canvas ＋",
    "menu.gear": "Gear",
  },
  /** The blocks of a menu that are no command of the palette: their names in the editor. */
  keys: {
    "terminal.restart": "Restart",
    "router.follow": "Follow Settings (model router)",
    "terminal.model": "Default model",
    "group.speciality": "Speciality",
    "group.pantheon": "Pantheon",
    "agent.install": "Install another agent…",
    "agent.launch.shell": "Shell",
    "studio.markdown": "Markdown",
    "gear.theme": "Theme",
    "gear.autoArrange": "Auto-arrange",
    "gear.followWaiting": "Go to agents that ask",
    "gear.nativeNotifications": "Windows notifications",
    "gear.modelRouter": "Model router",
    "gear.allSettings": "All settings…",
  } as Record<string, string>,
  title: "Menus",
  /** One line under the title: what changes and what stays. */
  intro: "Hide, pin and move the rows of each menu. A row hidden here is still in the function palette.",
  paletteKey: "Ctrl+Shift+P",
  groups: { pinned: "Pinned to the top", inMenu: "In the menu", inGear: "In the gear menu", hidden: "Hidden", notInGear: "Not in the gear menu" },
  changed: "Changed",
  none: "Nothing here",
  actions: {
    label: (name: string) => `Actions for ${name}`,
    pin: "Pin to the top",
    unpin: "Unpin",
    hide: "Hide",
    show: "Show",
    up: "Move up",
    down: "Move down",
  },
  reset: "Reset this menu",
  resetDone: (menu: string) => `${menu} is back to its default`,
  undo: "Undo",
  resetAll: "Reset all menus…",
  resetAllTitle: "Reset every menu?",
  resetAllBody: "Hidden, pinned and moved rows go back to the defaults",
  resetAllConfirm: "Reset all",
  cancel: "Cancel",
  lockedLabel: "Locked",
});
