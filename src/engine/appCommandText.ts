/** A command the app has its own place for, typed in a chat (`./appCommands.ts`). Pure: the Chat view's page reads it too. */
export interface AppCommand {
  name: "resume" | "config" | "plugin" | "skills";
  /** What was typed after it. */
  words: string;
}

export const APP_COMMANDS = ["resume", "config", "plugin", "skills"] as const;

/** The command of the app's that message `text` is, if it is one. `/config key=value` is Claude's own, and goes to it. */
export function appCommand(text: string): AppCommand | null {
  const match = /^\/(resume|config|plugins?|skills)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!match) return null;
  const name = match[1] === "plugins" ? "plugin" : (match[1] as AppCommand["name"]);
  const words = (match[2] ?? "").trim();
  return name !== "resume" && words ? null : { name, words };
}
