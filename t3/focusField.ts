// The app gives the keyboard to the page's message field: something the person picked in the app's browser went into it, and
// their words come after it. The page draws the new words a moment later and keeps the caret where it stood, between two
// picks: until the person types or presses, for as long as the words may take to come, the caret goes back to the end.

const WORDS_COME = 1500;

const toEnd = (field: HTMLElement) => {
  const selection = field.ownerDocument.getSelection();
  selection?.selectAllChildren(field);
  selection?.collapseToEnd();
};

let release: (() => void) | null = null;

export function focusField(field: HTMLElement | null) {
  release?.();
  if (!field) return;
  field.focus();
  toEnd(field);
  const page = field.ownerDocument;
  const drawn = new MutationObserver(() => toEnd(field));
  const stop = () => {
    drawn.disconnect();
    clearTimeout(timer);
    for (const act of ["keydown", "pointerdown", "beforeinput"]) page.removeEventListener(act, stop, true);
    release = null;
  };
  const timer = setTimeout(stop, WORDS_COME);
  drawn.observe(field, { childList: true, subtree: true, characterData: true });
  for (const act of ["keydown", "pointerdown", "beforeinput"]) page.addEventListener(act, stop, true);
  release = stop;
}
