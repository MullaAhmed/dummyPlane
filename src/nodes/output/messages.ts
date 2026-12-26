import { defineMessages } from "@/i18n";

/** The output node's words: its header, its menu, its notices. */
export const outputMessages = defineMessages({
  untitled: "Output",
  missing: "This output is gone",
  from: (name: string) => `From ${name}`,
  /** What the verdict's mark is called, for a screen reader: the mark is a shape, not only a colour. */
  verdict: { success: "Verdict: success", warning: "Verdict: warning", danger: "Verdict: error", info: "Verdict: note", neutral: "Verdict" },
  fromGone: "From an agent no longer on the canvas",
  updated: (when: string) => `Updated ${when}`,
  enlarge: "Open in a tab",
  /** In a conversation: its node was deleted, or its canvas closed. */
  offCanvas: "No longer on the canvas",
  /** In a conversation in a browser (web access): drawn from the chat, its buttons off. */
  asShown: "As shown in this chat",
  onThePc: "Press it on the PC",
  showAll: "Show all",
  showLess: "Show less",
  /** In its tab: back to the output on its canvas. */
  showOnCanvas: "Show on canvas",
  copy: "Copy as text",
  more: "More",
  copySource: "Copy source",
  copyLink: "Copy link",
  showSource: "Show source",
  showOutput: "Show output",
  close: "Close",
  /** The zoom of the output's own content (not the canvas's): its control in the header, in the node and in the tab. */
  zoom: "Zoom",
  zoomOut: "Zoom out",
  zoomIn: "Zoom in",
  /** The ⋯ menu's row that gives 100 % back (the header's percentage button does the same, and says it in its tooltip). */
  zoomReset: "Back to 100%",
  /** The percentage is a button: it gives 100 % back. At 100 % there is nothing to give back. */
  zoomNow: (percent: number) => (percent === 100 ? "Zoom 100%" : `Zoom ${percent}% – back to 100%`),
  copied: "Copied",
  linkCopied: "Link copied",
  linkCopiedNext: "Paste it to an agent",
  copyFailed: "Could not copy to the clipboard",
  // The button's own label goes under it.
  sent: (name: string) => `Sent to ${name}`,
  notSent: "Nothing was sent",
  notSentNext: (name: string) => `${name} is not running`,
});
