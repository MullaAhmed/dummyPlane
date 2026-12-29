// The bare name "T3" in what the built client says, beside the product names (t3/vite.config.ts BRAND_WORDS). Read by the
// build, which rewrites it, and by the scan (t3/brand-check.mjs), which fails on one that is left.

/**
 * The client's own English, rewritten by exact string, the first that fits winning. Each must be found in the build, or
 * the build fails: an update of the client that reworded one is looked at, never guessed.
 */
export const PHRASES = [
  ["T3%20Code", "dummyPlane"],
  ["T3 Chat", "Chat"],
  ["a T3 thread", "a thread"],
  ["T3 threads", "threads"],
  ["T3 thread metadata", "thread metadata"],
  ["a T3 environment", "an environment"],
  ["T3 environments", "environments"],
  ["a T3 tool", "an engine tool"],
  ["T3 team", "team"],
  ["T3 server", "server"],
  ["T3 Server", "server"],
  ["T3 desktop", "the desktop app"],
  ["T3 process", "Engine process"],
  ["T3 system footprint", "Engine system footprint"],
  ["T3 operations", "engine operations"],
  ["T3 home", "engine home"],
  ["T3 project file", "Project file"],
  ["T3 could not", "The engine could not"],
  ["T3 requests zero", "dummyPlane requests zero"],
  ["T3 stops this", "the engine stops this"],
  ["muted T3 blue", "muted blue"],
  ["limits threads to Supervised", "limits chats to Ask first"],
  ["limits threads to Auto-accept edits", "limits chats to Edit files"],
  ["Click to steer, ", "Click to send now, "],
  ["Steer · waiting to be read", "Sent now · waiting to be read"],
  ["It reads steers between steps", "It reads messages between steps"],
  ["Originally queued, then promoted to steer the active turn", "Queued first, then sent into the work under way"],
  ["Steered the active turn", "Sent into the work under way"],
  ["Cut off by a steer", "Cut off by a message sent now"],
  ["or steer the current run", "or send them into the current run"],
  ["Opposite Queue or Steer Action", "Send Now, in the Work Under Way"],
  ["Edit from here", "Go back to before this message"],
  ["Rewind chat to before this message", "What came after it leaves the chat"],
  ["Revert and keep changes", "Go back, keep the files"],
  ["Revert files too", "Put the files back too"],
  ["Revert repositories too", "Put the repositories back too"],
  // The app writes licences (src/settings/messages.ts).
  ["Open source licenses", "Open-source licences"],
  ["open-source licenses", "open-source licences"],
  ["View licenses", "View licences"],
  ["Search licenses", "Search licences"],
  ["No licenses match", "No licences match"],
];

/**
 * The card's words for the same things (src/chat/messages.ts), so that each has one name in both views. Each is a whole
 * string of the client's, and must be found as those above.
 */
export const CARD_WORDS = new Map([
  ["Command approval", "Wants to run a command"],
  ["File change approval", "Wants to change a file"],
  ["File read approval", "Wants to read a file"],
  ["App permission approval", "Wants your approval"],
  ["App access approval", "Wants to use an app"],
  ["Input requested", "Has a question"],
  ["Send feedback to decline this request", "Write a message to deny this request"],
  ["Resume thread", "Continue"],
  ["Steer message", "Send now"],
  ["Steer", "Send now"],
  ["Queue message", "Send next, after this work"],
  ["Find in thread", "Find in this chat"],
  ["Find in current thread", "Find in this chat"],
]);

/**
 * An option is named for what it does, with no "…" after it, as everywhere in dummyPlane (docs/design-system.md). Each is a
 * whole string of the client's, and must be found as those above. Not here: "Custom…", which the snooze menus and the
 * model editor both say (the menus' are patched, t3/manifest.json).
 */
export const OPTION_NAMES = new Map([
  ["Files…", "Attach files"],
  ["Folder…", "Attach a folder"],
  ["Open in…", "Open in another app"],
  ["New thread in...", "New chat in a project"],
  ["Add project action…", "Add a project action"],
  ["Add to group…", "Add to group"],
  ["Move to group…", "Move to group"],
  ["New group…", "New group"],
  ["Rename…", "Rename"],
  ["Delete…", "Delete"],
  ["Save current view…", "Save current view"],
  ["Rename view…", "Rename view"],
  ["Configure…", "Configure"],
  ["Other repositories...", "Other repositories"],
  ["Choose machine…", "Choose machine"],
  ["Review link…", "Review link"],
  ["Another address…", "Another address"],
]);

/** A search box's hint says what it searches, with no "…": "Search models". Never "Searching…", which is work under way. */
const SEARCH_HINT = /^(Search(?: [^.…]+)?)(?:\.\.\.|…)$/;

/**
 * A chat is a chat: the client says "thread", which the card and the rest of dummyPlane never do. Only the word standing in
 * a sentence or alone as a label, never a name in code ("thread", "thread.settle", "/settings/threads").
 */
const THREAD = /(?<=^|[ (“"]|\\n)(?:[Cc]hat )?([Tt])hread(s?)(?=$|[ `"”,;?!…’']|\.(?![\w$])|:(?=$|[ \n]))/g;

function chatIn(text) {
  return text.replace(THREAD, (word, t, s, at) => {
    // A small word that opens a string without a space after it is a name in code, or the start of one.
    if (t === "t" && at === 0 && text[word.length] !== " ") return word;
    return `${t === "T" && !word.startsWith("chat") ? "C" : "c"}hat${s}`;
  });
}

/**
 * The client's own English in the words of dummyPlane's cards. Its strings alone, found by `parse` (the build's own): the
 * same words are names all over its code. `found` collects the CARD_WORDS and OPTION_NAMES that were there.
 */
export function sayAsCard(code, parse, found) {
  if (!/thread|steer|approval|(?:…|\w\.\.\.)["'`]/i.test(code)) return code;
  const edits = [];
  const visit = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return void node.forEach(visit);
    const text = node.type === "TemplateElement" ? node.value.raw : node.type === "Literal" && typeof node.value === "string" ? code.slice(node.start + 1, node.end - 1) : null;
    if (text !== null) {
      const card = CARD_WORDS.get(text) ?? OPTION_NAMES.get(text);
      if (card !== undefined) found?.add(text);
      const said = card ?? chatIn(text).replace(SEARCH_HINT, "$1");
      // The element's own place differs between parsers (with or without its marks): its text is looked up from there.
      if (said !== text) edits.push([code.indexOf(text, node.start), text, said]);
      return;
    }
    for (const key in node) if (key !== "type" && key !== "start" && key !== "end") visit(node[key]);
  };
  visit(parse(code));
  let out = "";
  let from = 0;
  for (const [at, text, said] of edits.sort((a, b) => a[0] - b[0])) {
    out += code.slice(from, at) + said;
    from = at + text.length;
  }
  return out + code.slice(from);
}

/** The translations' chunks, by the language each is named after: there the name is rewritten wherever it is text. */
export const LANGUAGES = new Set(["de", "en", "es", "fr", "ja", "ko", "pl", "pt-BR", "ru", "sv", "zh"]);

/**
 * "T3" standing in text, never a minified name that happens to be T3: beside a word (a space or a hyphen apart, or none
 * in a script that writes none), at the end of a sentence, or a whole quoted string.
 */
export const TEXT = /(?<![\w$./@:-])T3(?=:s |[ -]\p{L}{2}|[ -][^\x00-\x7F]|[^\x00-\x7F])|(?<=[^\x00-\x7F] ?|\p{L} )T3(?=[.!?。](?!\w)| |[,;:)](?= )|["'`<]|[^\x00-\x7F])|(?<=["'`>])T3(?=["'`<])/gu;

/**
 * What looks like text and is code, or the engine's own: its workflow scripts call their toolkit `T3`, a mark of its
 * agents' notes starts `T3-INSIGHT`, and a minified import or export may rename something `T3`.
 */
const CODE = [/= T3;/g, /T3-INSIGHT/g, /(?<=[{,])T3 as [\w$]+(?=[,}])/g];

/** `text` with what is code blanked, everything else where it stood. */
const withoutCode = (text) => CODE.reduce((t, code) => t.replace(code, (m) => " ".repeat(m.length)), text);

/** `code` with every phrase rewritten; `found` collects the ones that were there. */
export function rewritePhrases(code, found) {
  return PHRASES.reduce((text, [from, to]) => {
    if (!text.includes(from)) return text;
    found?.add(from);
    return text.replaceAll(from, to);
  }, code);
}

/** A translation's chunk with what the phrases left of the name said as ours. */
export function rewriteTranslation(code) {
  let out = "";
  let from = 0;
  for (const { index } of withoutCode(code).matchAll(TEXT)) {
    out += `${code.slice(from, index)}dummyPlane`;
    from = index + 2;
  }
  return out + code.slice(from);
}

/** Where `text` still says the name. */
export function t3WordsIn(text) {
  const plain = withoutCode(text);
  return [...plain.matchAll(TEXT), ...plain.matchAll(/T3%20/g)];
}
