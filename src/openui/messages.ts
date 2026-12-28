import { defineMessages } from "@/i18n";

/** The words of generated output's own chrome: its notices, its source toggle, its disabled buttons. */
export const openuiMessages = defineMessages({
  notShown: "Part of this output could not be shown",
  showSource: "Show source",
  hideSource: "Hide source",
  noAgent: "No agent to send this to",
  sent: (label: string) => `“${label}” sent to the agent`,
  buttonSent: "Sent",
  tableEmpty: "No rows",
  openLink: (url: string) => `Open ${url}`,
  /** What a drawn Mermaid diagram is to a screen reader: its source, which says it in words. */
  diagram: (source: string) => `Diagram: ${source}`,
  copied: "Copied",
  copyCode: "Copy code",
  copyFailed: "Could not copy",
  sortBy: (column: string) => (column ? `Sort by ${column}` : "Sort by this column"),
  allRows: (count: number) => `Show all ${count.toLocaleString("en-US")} rows`,
  fewerRows: "Show fewer rows",
  enlargeImage: (alt: string) => (alt ? `Enlarge ${alt}` : "Enlarge the image"),
  imageWeb: "Web images are not shown in dummyPlane",
  imageLoading: "Loading the image",
  imageNotFound: "Image not found",
  imageRefused: "Not a PNG, JPEG, WebP or GIF image",
  imagePath: "Not an absolute local path",
  imageTooLarge: "Image is over 20 MB",
  imageUnreadable: "Image could not be read",
  imageElsewhere: "Shown on the PC only",
  imageBroken: "Image could not be drawn",
});
