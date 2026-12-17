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
  /** In its tab: back to the output on its canvas. */
  showOnCanvas: "Show on canvas",
  copy: "Copy as text",
  more: "More",
  copySource: "Copy source",
  copyLink: "Copy link",
  showSource: "Show source",
  showOutput: "Show output",
  close: "Close",
  copied: "Copied",
  linkCopied: "Link copied",
  linkCopiedNext: "Paste it to an agent",
  copyFailed: "Could not copy to the clipboard",
  // The button's own label goes under it.
  sent: (name: string) => `Sent to ${name}`,
  notSent: "Nothing was sent",
  notSentNext: (name: string) => `${name} is not running`,
});
