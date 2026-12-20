import { defineMessages } from "@/i18n";

/** What an agent works without, as the person has not approved it. `line`: the names, worded and cut by Rust (library/hold.rs). */
export const withoutMessages = defineMessages({
  lead: {
    waits: "Works without what you have not approved",
    /** One of the things may refuse a call: what it checks, nobody checks for this agent. */
    refuses: "A check of this project is off for this agent",
    fault: "Works without parts of this project's setup",
    unsearched: "Skills in subfolders were not looked for",
  },
  detail: {
    waits: (line: string) => line,
    /** Not "you have not approved": a check that was approved can be off too, its program unable to leave out the rest alone. */
    refuses: (line: string) => `Something waits for your approval, so it works without ${line}`,
    fault: (line: string) => `dummyPlane could not read what you approved. To be safe, it left out ${line}`,
    unsearched: "git did not answer, so this agent may use one you have not approved",
  },
  /** After the names, when both are true. */
  also: "Skills in subfolders were not looked for, as git did not answer",
  look: "See what waits",
  /** Nothing may wait: the app's own fault is told there. */
  openLibrary: "Open the Library",
});
