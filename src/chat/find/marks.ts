import { asSearched, placesOf } from "@/engine/findText";

/*
 * Find on the page: where a match's words stand among those drawn, their marks, and the way to them. The marks are the
 * browser's own (CSS Custom Highlight), so no row is drawn again for them. Without it the words are still gone to.
 */

const BLOCK = /^(?:P|DIV|LI|UL|OL|H[1-6]|PRE|TABLE|TR|TD|TH|BLOCKQUOTE|DL|DT|DD|SUMMARY|DETAILS|SECTION|BR)$/;
/** The most matches marked in one text: past that, all of it is marked and nothing more is learnt. */
const MOST = 500;

/** Where each match of `query` stands in `element`, in order: words may run over bold, code and links, not from one block into the next. */
export function rangesIn(element: Element, query: string): Range[] {
  const nodes: { node: Text; from: number }[] = [];
  let text = "";
  const walk = (parent: Node) => {
    for (const child of parent.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        nodes.push({ node: child as Text, from: text.length });
        text += child.nodeValue ?? "";
      } else if (child.nodeType === Node.ELEMENT_NODE && (child as Element).tagName.toUpperCase() !== "SVG") {
        const block = BLOCK.test((child as Element).tagName);
        if (block) text += "\u0000";
        walk(child);
        if (block) text += "\u0000";
      }
    }
  };
  walk(element);
  let at = 0;
  return placesOf(asSearched(text), query, MOST).map((place) => {
    // Matches come in order, and so do the nodes.
    const spot = (offset: number, end: boolean) => {
      while (at + 1 < nodes.length && (end ? nodes[at + 1].from < offset : nodes[at + 1].from <= offset)) at++;
      return [nodes[at].node, Math.min(offset - nodes[at].from, nodes[at].node.length)] as const;
    };
    const range = document.createRange();
    range.setStart(...spot(place, false));
    range.setEnd(...spot(place + query.length, true));
    return range;
  });
}

/** Each text drawn in `log`, by the id it is found under. */
export function textsIn(log: Element): Map<string, HTMLElement> {
  return new Map([...log.querySelectorAll<HTMLElement>("[data-find]")].map((element) => [element.dataset.find!, element]));
}

/** What each card with find has marked: the names are the page's, the cards may be several. */
const marked = new Map<object, { all: readonly Range[]; now: Range | null }>();

/** The marks of the card `owner`, in place of those it had; null for none. */
export function mark(owner: object, marks: { all: readonly Range[]; now: Range | null } | null): void {
  if (marks) marked.set(owner, marks);
  else marked.delete(owner);
  if (typeof CSS === "undefined" || !CSS.highlights || typeof Highlight === "undefined") return;
  const each = [...marked.values()];
  CSS.highlights.set("dp-find", new Highlight(...each.flatMap(({ all, now }) => all.filter((range) => range !== now))));
  CSS.highlights.set("dp-find-now", new Highlight(...each.flatMap(({ now }) => (now ? [now] : []))));
}

/** The room kept round words gone to, in px. */
const EDGE = 8;

/**
 * Brings `range` into view in `log` and in what scrolls inside it (a wide code block, a long answer), and in nothing
 * else: the canvas, which scrolls nodes too, stays where it is. Words in view already are left there. The card may be drawn at any zoom.
 */
export function bringInView(log: HTMLElement, range: Range): void {
  for (let box = range.startContainer.parentElement; box; box = box.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(box);
    const scrolls = (overflow: string) => overflow === "auto" || overflow === "scroll";
    if (box === log || scrolls(overflowX) || scrolls(overflowY)) {
      const view = box.getBoundingClientRect();
      const words = range.getBoundingClientRect();
      const zoom = view.height / box.offsetHeight || 1;
      if (words.top < view.top + EDGE * zoom || words.bottom > view.bottom - EDGE * zoom) box.scrollTop += (words.top - view.top) / zoom - box.clientHeight / 3;
      if (words.left < view.left || words.right > view.right) box.scrollLeft += (words.left - view.left) / zoom - box.clientWidth / 3;
    }
    if (box === log) return;
  }
}

/** Whether `element` stands, some of it, in the box of `log`, or a screen above or under it. */
export function isNear(log: Element, element: Element): boolean {
  const view = log.getBoundingClientRect();
  const box = element.getBoundingClientRect();
  return box.bottom >= view.top - view.height && box.top <= view.bottom + view.height;
}

/** The first text of `log` that shows in it. */
export function firstInView(log: Element): string | undefined {
  const view = log.getBoundingClientRect();
  for (const element of log.querySelectorAll<HTMLElement>("[data-find]")) if (element.getBoundingClientRect().bottom > view.top) return element.dataset.find;
}
