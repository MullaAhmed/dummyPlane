import { defineMessages } from "@/i18n";

/** Settings › Web access. */
export const webAccessMessages = defineMessages({
  group: "This PC",
  toggle: "Use dummyPlane in a browser",
  toggleHint: "On this PC only, while dummyPlane is open",
  turningOn: "Turning on…",
  address: "Address",
  open: "Open in browser",
  copy: "Copy link",
  copied: "Link copied",
  copiedNext: "It pairs one browser, within 5 minutes",
  browsers: "Paired browsers",
  none: "None yet: Open in browser pairs your default one",
  connected: "Connected now",
  seen: (when: string) => `Last used ${when}`,
  remove: "Remove",
  removeNamed: (name: string) => `Remove ${name}`,
  notOn: "Web access was not turned on",
  notOff: "Web access was not turned off",
  notRemoved: "The browser was not removed",
  notOpened: "The browser was not opened",
  notCopied: "The link was not copied",
});
