/**
 * What of a submitted prompt the user typed, and whether it tells the agent it is the manager (`./manager.ts`).
 *
 * A CLI's hook gives the prompt as one text. Claude Code wraps a long paste in <pasted_content>, but a short one reaches
 * it as typing does, so what was pasted into a terminal or a chat's field, and what dummyPlane typed itself, is kept here
 * (`notePasted`) and taken out of the next prompt.
 */

/** The command bar's own pastes: its text goes to the agents picked, whichever they are. */
export const COMMAND_BAR = "";

/** The most kept per terminal between two prompts. */
const KEPT = 8;

const pasted = new Map<string, string[]>();

/** A prompt that is dummyPlane's own (a report, a message, a sub-agent's task), pasted or typed. */
const OWN_LINE = /^\s*(?:<pasted_content[^>]*>\s*)?\[dummyPlane\b/;

/** `text` reached `nodeId` without being typed there. A line of dummyPlane's own is known by its mark. */
export function notePasted(nodeId: string, text: string) {
  if (!text.trim() || OWN_LINE.test(text)) return;
  pasted.set(nodeId, [...(pasted.get(nodeId) ?? []), text].slice(-KEPT));
}

/** A paste of more than one line into a field or a terminal: one line is as good as typed. */
export function notePastedBlock(nodeId: string, text: string) {
  if (/[\r\n]/.test(text.trim())) notePasted(nodeId, text);
}

/** The tags Claude Code puts round what the user did not type: one cut short (the hook keeps the start) runs to the end. */
const WRAPPERS = "pasted_content|system-reminder|task-notification|cross-session-message|teammate-message|agent-message";

/** The prompt without its wrapped blocks, dummyPlane's lines and what follows them, code, and quoted words and lines. */
function unquoted(prompt: string): string {
  return (
    prompt
      .replace(new RegExp(`<(${WRAPPERS})\\b[^>]*>[\\s\\S]*?(?:</\\1\\b[^>]*>|$)`, "g"), "\n")
      .replace(/<([A-Za-z][\w-]*)\b[^>]*>[\s\S]*?<\/\1\b[^>]*>/g, "\n")
      .split(/^[ \t]*\[dummyPlane\b/m)[0]
      .replace(/```[\s\S]*?(?:```|$)/g, "\n")
      .replace(/`[^`\n]*`|"[^"\n]*"|“[^”\n]*”|«[^»\n]*»/g, " q ")
      // Single quotes, but not an apostrophe inside a word.
      .replace(/(?<![\p{L}\p{N}])(?:'[^'\n]*'|‘[^\n]*?’)(?![\p{L}\p{N}])/gu, " q ")
      .replace(/^[ \t]*>.*$/gm, "")
  );
}

/** A paste as the prompt may hold it: the terminal turns its line ends into others. */
const asWritten = (text: string) => new RegExp(text.trim().split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"), "g");

/** What may stand before the telling words, at a clause's start. */
const LEAD = "(?:(?:ok|okay|so|now|then|also|please|pls|hey|hi|hello|well|alright|right|great|good|yes|yeah|just|again|remember|today|tonight|from now on|for now|for this one|for (?:this|the) (?:session|task|run|project)|for this) )*";
const ARTICLE = "(?:the|a|an|our|my)(?: new| only| one)?";
/** "You are the manager": said of the one reading. */
const YOU_ARE = `(?:you are|you're|youre|you r|u r|ur|you will be|you'll be|you are going to be|you're going to be)(?: now| also)?(?: going to be| acting as| working as)? ${ARTICLE} manager`;
/** "Act as the manager", "can you act as manager", "I want you to be the manager". */
const ASKED = "(?:(?:i want|i need|i'd like) you to |(?:can|could|will|would) you (?:please )?|you (?:should |must |will |need to |have to |are to )|you'll |please )?(?:only |now )?";
const ACT = `${ASKED}(?:act|work|behave|serve)(?: only| now)? (?:as|like) (?:${ARTICLE} )?manager`;
const BE = `${ASKED}be ${ARTICLE} manager`;
/** Not a manager of something else's name ("the manager class"), its owner ("the manager's"), nor a manager no longer. */
const END = "(?![\\w'’-])(?! (?:class|component|module|service|object|file|function|type|hook|node|process|pattern|no longer|no more|anymore|any more)\\b)";

const SAID_OF_YOU = new RegExp(`^${LEAD}${YOU_ARE}${END}`);
const REQUESTED = new RegExp(`^${LEAD}(?:${ACT}|${BE})${END}`);

/** Reported, conditional, or what another is to do: the words that follow it in the same sentence are not told to the reader. */
const NOT_TO_YOU = /\b(?:said|say|says|saying|tell|tells|told|telling|ask|asks|asked|asking|wrote|writes|reply|replied|message|send|sends|sent|sending|write|forward|if|whether|unless|when|whenever)\b|\b(?:have|let|make|want|need|get)s? (?!you\b|me\b)[a-z]+ (?:to|act|be|read)\b/;

/**
 * Whether `text` tells its reader it is the manager: plain phrasings only, at the start of a clause, with nothing before
 * it in its sentence that makes it another's ("tell Robin: you are the manager"). In doubt it says no: the switch in the
 * Edit tab is one click.
 */
export function saysManager(text: string): boolean {
  // A colon carries its sentence onto the next line.
  const lines = text.replace(/’/g, "'").replace(/:[ \t]*\r?\n\s*/g, ": ");
  return (lines.match(/[^.!?;\n]+[.!?;]*/g) ?? []).some((sentence) =>
    sentence
      .toLowerCase()
      .split(/[,:()—–]| - |\b(?:and|but|so)\b/)
      .some((clause, at, clauses) => {
        const words = clause.replace(/\s+/g, " ").replace(/^[\s*#@-]+/, "").trim();
        // "You're the manager?" asks; "can you act as the manager?" requests.
        const told = REQUESTED.test(words) || (SAID_OF_YOU.test(words) && !sentence.trimEnd().endsWith("?"));
        return told && !clauses.slice(0, at).some((before) => NOT_TO_YOU.test(before));
      }),
  );
}

/**
 * Whether the prompt `nodeId` got says, in words the user typed there, that it is the manager. It uses up what was noted
 * as pasted there, but not on a line of dummyPlane's own: the user's next prompt is still to come.
 */
export function typedSaysManager(nodeId: string, prompt: string): boolean {
  if (OWN_LINE.test(prompt)) return false;
  const noted = pasted.get(nodeId) ?? [];
  pasted.delete(nodeId);
  let typed = prompt;
  for (const block of noted) {
    const without = typed.replace(asWritten(block), "\n");
    // Edited since it was pasted: what it says cannot be told from what was typed.
    if (without === typed && saysManager(block)) return false;
    typed = without;
  }
  return saysManager(unquoted(typed));
}
