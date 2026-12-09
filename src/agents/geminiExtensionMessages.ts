import { defineMessages } from "@/i18n";

/** The one question about giving Gemini dummyPlane's tools, and what it answers with. `cli`: Gemini's label. */
export const geminiExtensionMessages = defineMessages({
  title: (cli: string) => `Give ${cli} dummyPlane's tools?`,
  description: (cli: string) =>
    `${cli} takes dummyPlane's steps, outputs, boards and role through one extension, "dummyplane", that dummyPlane links into ${cli} (it runs "gemini extensions link"; nothing else in ${cli}'s folder changes). Without it ${cli} still runs here, with no tools. You are asked once; Settings > Agents can link it later.`,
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
