/**
 * The words of an approval as its card shows them. An Allow must be for what the person read: a character a screen would
 * not draw, or would draw in another order, is named where it stands, and a cut is said.
 */

/**
 * `text`: the prompt, each hidden character replaced by its name (such as "U+202E"); a very long one has its middle left
 * out, its beginning and its end kept. `cut`: something was left out. `hidden`: those names, each once, in the order first
 * met. Line breaks, tabs, and the joiners and selectors inside an emoji are not hidden characters.
 */
export function approvalText(_prompt: string): { text: string; cut: boolean; hidden: string[] } {
  throw new Error("approvalText is not written yet");
}
