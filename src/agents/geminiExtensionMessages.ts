import { defineMessages } from "@/i18n";

/** The one question about giving Gemini dummyPlane's tools, and what it answers with. `cli`: Gemini's label. */
export const geminiExtensionMessages = defineMessages({
  title: (cli: string) => `Give ${cli} dummyPlane's tools?`,
  description: (cli: string) => `It adds one extension to ${cli} and changes nothing else in its folder. Without it, ${cli} runs with no dummyPlane tools.`,
  confirm: "Link the extension",
  cancel: "Not now",
  linked: (cli: string) => `${cli} has dummyPlane's extension. It applies to the terminals you start from now on.`,
  failed: (cli: string) => `${cli} could not link dummyPlane's extension`,
  // Settings > Agents
  rowLabel: (cli: string) => `${cli} tools`,
  rowHint: (cli: string) => `The extension that gives ${cli} dummyPlane's steps, outputs, boards and role.`,
  rowLinked: "Linked",
  rowLink: "Link the extension",
});
