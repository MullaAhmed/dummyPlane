import { defineMessages, plural } from "@/i18n";

/** The corner widget's own texts; its rows' lines come written in its snapshot (`./snapshot`). */
export const widgetMessages = defineMessages({
  /** The window's name, for assistive technology. */
  label: "dummyPlane, while minimized",
  waiting: "Waiting for you",
  unread: "Unread",
  /** Nothing waits and nothing is unread. */
  quiet: "Nothing needs you",
  /** Before the main window has handed the first snapshot. */
  loading: "Loading…",
  more: (count: number) => `+ ${plural(count, "more", "more")}`,
  open: "Open dummyPlane",
  collapse: "Make smaller",
  expand: "Show the list",
  close: "Hide until next time",
  /** The collapsed bar's line. */
  summary: (waiting: number, unread: number) =>
    waiting === 0 && unread === 0
      ? "Nothing needs you"
      : [waiting > 0 ? `${waiting} waiting` : null, unread > 0 ? `${unread} unread` : null].filter(Boolean).join(" · "),
});
