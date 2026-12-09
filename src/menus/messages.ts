import { defineMessages } from "@/i18n";

/** Settings > Menus: the names of the menus, and why a row cannot be hidden. */
export const menusMessages = defineMessages({
  locks: {
    "terminal.stop": "Always here: the one row that stops its process",
    "group.close": "Always here: a group closes from its menu",
    "agent.install": "Always here: how another agent gets installed",
    "gear.allSettings": "Always here: the way into Settings",
  },
});
