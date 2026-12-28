// Inside the Chat view's client (bundled with t3/bridge.ts). dummyPlane's controls in the page's header (`.dp-around`, the
// PanelLayoutControls.tsx patch) stand fixed over the window's top right, and the page keeps room there for its own toggles
// alone: over the chat's title, or, with the right panel open, over its tabs, their × and the +. Their width changes (who
// waits, the step's words, a count), so it is measured: the row under them keeps clear of what they take (`--dp-room`,
// ./cohesive.css), and short of room they say less, step by step (`data-dp-fit`), before the row under them loses any.
// In a small window the panel lies over the chat and holds them on a line of their own: there they only say less.

/** What is left of the words, from all of them to the marks alone, and the marks on a line under the tabs. ./cohesive.css has each. */
export const MARKS = 3;
export const LINE = 4;

/** The least left to the chat's project and name, and to the tabs before the marks leave their line. */
const TITLE_ROOM = 260;
const TABS_LEAST = 120;
const GAP = 8;

/** The first step at which `takes` leaves `need` in `row`; the marks go under the tabs where not even `TABS_LEAST` is left. */
export function fitOf(takes: (fit: number) => number, row: number, need: number): number {
  for (let fit = 0; fit < MARKS; fit++) if (row - takes(fit) >= need) return fit;
  return row - takes(MARKS) >= Math.min(need, TABS_LEAST) ? MARKS : LINE;
}

/** How wide what stands in `row` is, all of it shown. */
function widthIn(row: Element | null): number {
  const all = [...(row?.children ?? [])]
    .map((one) => one.getBoundingClientRect())
    // Not the drag's own hidden words for a screen reader, which stand at the window's corner.
    .filter((at) => at.width > 1);
  return all.length === 0 ? 0 : Math.max(...all.map((at) => at.right)) - Math.min(...all.map((at) => at.left));
}

/** Holds the room of the controls `around` stands in, as they and the row under them change. Answers the stop. */
export function holdRoom(win: Window & typeof globalThis, around: HTMLElement): () => void {
  const doc = around.ownerDocument;
  const root = doc.documentElement;
  let watched: (Element | null)[] = [];

  const fit = () => {
    const sheet = around.closest("[data-right-panel-tabbar]");
    const controls = sheet ? around.parentElement : around.closest("[data-workspace-titlebar-controls]");
    if (!controls) return;
    // The page's own word that its panel is open beside the chat: its maximize toggle shows.
    const panel = sheet ?? (controls.querySelector(':scope > span[aria-hidden="false"]') ? doc.querySelector("[data-right-panel-tabbar]") : null);
    const row = panel ?? doc.querySelector("[data-chat-header] .pr-24");
    watch([controls, row, panel?.querySelector("[data-right-panel-tab-list]") ?? null]);
    if (!row) return;
    // The panel slides in: its right edge is the window's, wherever it is meanwhile.
    const right = panel ? win.innerWidth : row.getBoundingClientRect().right;
    const takes = (step: number) => {
      around.dataset.dpFit = String(step);
      const at = controls.getBoundingClientRect();
      return (sheet ? widthIn(around) : right - at.left) + GAP;
    };
    // "Back to chat" stands before the tabs where the panel took the chat's place (ChatView.tsx patch).
    const back = panel?.querySelector("[data-dp-back]")?.getBoundingClientRect().width ?? 0;
    const has = row.clientWidth - (back && back + GAP);
    const need = sheet ? 0 : panel ? GAP + widthIn(panel.querySelector("[data-right-panel-tab-list] .w-max")) : TITLE_ROOM;
    delete around.dataset.dpCanvas;
    const wanted = fitOf(takes, has, need);
    // Under the panel's tabs only: the chat's name has no line below it to give, nor the line itself another.
    const step = panel && !sheet ? wanted : Math.min(wanted, MARKS);
    // The card's button has its word only where every other word stands with it: it never costs another one.
    if (step === 0) {
      around.dataset.dpCanvas = "";
      if (has - takes(0) < need) delete around.dataset.dpCanvas;
    }
    const room = Math.ceil(takes(step));
    root.toggleAttribute("data-dp-line", step === LINE);
    if (sheet) root.style.removeProperty("--dp-room");
    else root.style.setProperty("--dp-room", `${room}px`);
  };

  const sizes = new win.ResizeObserver(fit);
  const words = new win.MutationObserver(fit);
  function watch(next: (Element | null)[]) {
    if (next.every((one, i) => one === watched[i]) && watched.length > 0) return;
    watched = next;
    sizes.disconnect();
    words.disconnect();
    const [controls, row, tabs] = next;
    for (const one of [controls, row]) if (one) sizes.observe(one);
    words.observe(around, { childList: true, subtree: true, characterData: true });
    if (controls) words.observe(controls, { subtree: true, attributes: true, attributeFilter: ["aria-hidden"] });
    if (tabs) words.observe(tabs, { childList: true, subtree: true, characterData: true });
  }
  win.addEventListener("resize", fit);
  fit();
  return () => {
    sizes.disconnect();
    words.disconnect();
    win.removeEventListener("resize", fit);
    root.style.removeProperty("--dp-room");
    root.removeAttribute("data-dp-line");
  };
}
