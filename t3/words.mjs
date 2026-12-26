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
];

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
