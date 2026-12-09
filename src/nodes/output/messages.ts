import { defineMessages } from "@/i18n";

/** The output node's words: its header, its menu, its notices. */
export const outputMessages = defineMessages({
  untitled: "Output",
  missing: "This output is gone",
  from: (name: string) => `From ${name}`,
  /** The header's line when the output has a verdict: what it says, then who showed it. */
  verdictFrom: (verdict: string, from: string) => `${verdict} · ${from}`,
  /** What the verdict's mark is called, for a screen reader: the mark is a shape, not only a colour. */
  verdict: { success: "Verdict: success", warning: "Verdict: warning", danger: "Verdict: error", info: "Verdict: note", neutral: "Verdict" },
  fromGone: "From an agent no longer on the canvas",
  updated: (when: string) => `Updated ${when}`,
  enlarge: "Enlarge",
  copy: "Copy as text",
  more: "More",
  copySource: "Copy source",
  copyLink: "Copy link",
  showSource: "Show source",
  showOutput: "Show output",
  close: "Close",
  copied: "Copied",
  linkCopied: "Link copied: paste it to an agent, it reads it with read_node",
  copyFailed: "Could not copy to the clipboard",
  sent: (label: string, name: string) => `“${label}” sent to ${name}`,
  notSent: (name: string) => `${name} is not running: nothing was sent`,
});
