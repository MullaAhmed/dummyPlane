import { defineMessages, plural } from "@/i18n";

export const pauseMessages = defineMessages({
  /** Pause asked, the agent goes on working: it is not counted among the paused ones. */
  notPaused: (names: readonly string[]) => ({
    title: `${plural(names.length, "agent", "agents")} could not be paused`,
    description: `${names.join(", ")}: still working, stop it from its card`,
  }),
});
