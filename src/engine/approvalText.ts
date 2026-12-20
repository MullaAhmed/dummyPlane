/**
 * The words of an approval as its card shows them. An Allow must be for what the person read: a character a screen would
 * not draw, or would draw in another order, is named where it stands, and a cut is said.
 */

// The second alternative is what draws as nothing or a blank box, or reorders the words beside it; a line feed and a tab
// draw as themselves. Emoji hold joiners and selectors of that kind, so the first alternative takes each emoji whole.
const SCAN =
  /([0-9#*]\uFE0F\u20E3|(?=\p{Emoji})\p{Extended_Pictographic}[\uFE0E\uFE0F\u{1F3FB}-\u{1F3FF}]?(?:\u200D(?=\p{Emoji})\p{Extended_Pictographic}[\uFE0E\uFE0F\u{1F3FB}-\u{1F3FF}]?)*)|[\0-\x08\x0B-\x1F\x7F-\x9F\p{Zl}\p{Zp}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;

/** UTF-16 units a card shows of a very long prompt: of its beginning, and of its end. */
const HEAD = 96_000;
const TAIL = 4_000;

/** Whether `index` is the second half of a character, where a cut would break it. */
const splits = (text: string, index: number) => text.charCodeAt(index) >= 0xdc00 && text.charCodeAt(index) <= 0xdfff;

/**
 * `text`: the prompt, each hidden character replaced by its name (such as "U+202E"); a very long one has its middle left
 * out, its beginning and its end kept. `cut`: something was left out. `hidden`: those names, each once, in the order first
 * met. Line breaks, tabs, and the joiners and selectors inside an emoji are not hidden characters.
 */
export function approvalText(prompt: string): { text: string; cut: boolean; hidden: string[] } {
  const hidden = new Set<string>();
  const named = (part: string) =>
    part.replace(SCAN, (found: string, emoji: string | undefined) => {
      if (emoji) return found;
      const name = `U+${found.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;
      hidden.add(name);
      return `⟨${name}⟩`;
    });
  if (prompt.length <= HEAD + TAIL) {
    const text = named(prompt);
    return { text, cut: false, hidden: [...hidden] };
  }
  const end = splits(prompt, HEAD) ? HEAD - 1 : HEAD;
  const start = prompt.length - TAIL + (splits(prompt, prompt.length - TAIL) ? 1 : 0);
  const head = named(prompt.slice(0, end));
  // Not shown, but what it hides is still told.
  named(prompt.slice(end, start));
  const tail = named(prompt.slice(start));
  return { text: `${head}\n… ${start - end} characters left out …\n${tail}`, cut: true, hidden: [...hidden] };
}
