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
    "ring.canvas": "Canvas",
    "ring.terminal": "Terminal",
    "ring.group": "Group",
    "ring.fleet": "Fleet",
    "ring.selection": "Selection",
    "menu.terminal": "Terminal ⋯",
    "menu.fleet": "Fleet ⋯",
    "menu.group": "Group menu",
    "menu.add": "Add to canvas ＋",
    "menu.gear": "Gear",
  },
  /** The blocks of a menu that are no command of the palette: their names in the editor. */
  keys: {
    "launch.default": "Default agent",
    "launch.second": "Second launch",
    "terminal.pauseResume": "Pause or Resume",
    "selection.grouping": "Group, Ungroup or Paste",
    "terminal.arrange": "Arrange",
    "fleet.arrange": "Arrange",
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
  /** The two groups at the left. */
  navGroups: { rings: "Rings", menus: "Menus" },
  /** One line under the title of a ring's editor. */
  introRing: "Pin, hide and move the chips of each ring. A chip hidden here is still in the function palette.",
  ring: {
    /** The first level, with the places it takes (More takes one when it holds anything). */
    onRing: (places: number) => `On the ring (${places} of 8)`,
    inMore: "In More",
    toRing: "Pin to the ring",
    toMore: "Move to More",
    full: "The ring holds 7 and More. Move one to More first.",
    /** A step that made room by itself: the chip that went to More, said where the person is looking, with an Undo. */
    movedToMore: (names: string) => `${names} moved to More`,
    /** A chip whose command is the one of the moment: the rule it follows, under its name. */
    rules: {
      "launch.default": (agent: string) => `Default agent · ${agent}`,
      "launch.second": () => "Shell, or another agent when Shell is the default",
      "terminal.pauseResume": () => "Pause, or Resume while it is paused",
      "selection.grouping": () => "Group, Ungroup or Paste, by what is selected",
      "terminal.arrange": () => "Arranges its group, else the canvas",
      "fleet.arrange": () => "Arranges its group, else the canvas",
    } as Record<string, (agent: string) => string>,
    changeDefault: "Change in Settings > Agents",
  },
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
