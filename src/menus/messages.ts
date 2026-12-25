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
    // Each says what it is: beside the page's own "Canvas" and "Fleets", a bare "Canvas" or "Fleet" read as a section (NAV-05).
    "ring.canvas": "Canvas ring",
    "ring.terminal": "Terminal ring",
    "ring.group": "Group ring",
    "ring.fleet": "Fleet ring",
    "ring.selection": "Selection ring",
    "menu.terminal": "Terminal ⋯ menu",
    "menu.fleet": "Fleet ⋯ menu",
    "menu.group": "Group menu",
    "menu.add": "Add to canvas ＋ menu",
    "menu.gear": "Gear menu",
  },
  /** The blocks of a menu that are no command of the palette: their names in the editor. */
  keys: {
    "launch.default": "Default agent",
    "launch.second": "Second agent",
    "terminal.pauseResume": "Pause or Resume",
    "selection.grouping": "Group, Ungroup or Paste",
    "terminal.arrange": "Arrange",
    "fleet.arrange": "Arrange",
    "terminal.restart": "Restart",
    "router.follow": "Model router: follow Settings",
    "terminal.model": "Default model",
    "group.speciality": "Speciality",
    "group.pantheon": "Agent names",
    "agent.manager": "Manager",
    "agent.install": "Install another agent…",
    "agent.launch.shell": "dummyPlane terminal",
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
  navGroups: { rings: "Rings", menus: "Lists" },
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
      "launch.second": () => "Terminal, or another agent when Terminal is the default",
      "terminal.pauseResume": () => "Pause, or Resume while it is paused",
      "selection.grouping": () => "Group, Ungroup or Paste, by what is selected",
      "terminal.arrange": () => "Arranges its group, else the canvas",
      "fleet.arrange": () => "Arranges its group, else the canvas",
    } as Record<string, (agent: string) => string>,
    changeDefault: "Change in Settings > Agents",
  },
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
  resetDone: (menu: string) => `${menu} reset`,
  undo: "Undo",
  resetAll: "Reset all menus…",
  resetAllTitle: "Reset every menu?",
  resetAllBody: "Hidden, pinned and moved rows go back to the defaults",
  resetAllConfirm: "Reset all",
  cancel: "Cancel",
  lockedLabel: "Locked",
});
