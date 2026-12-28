// Inside the Chat view's client (bundled with t3/bridge.ts). dummyPlane's controls in the page's header (`.dp-around`, the
// PanelLayoutControls.tsx patch) stand fixed over the window's top right, and the page keeps room there for its own toggles
// alone: over the chat's title, or, with the right panel open, over its tabs, their × and the +. Their width changes (who
// waits, the step's words, a count), so it is measured: the row under them keeps clear of what they take (`--dp-room`,
// ./cohesive.css), and short of room they say less, step by step (`data-dp-fit`), before the row under them loses any.
// In a small window the panel is a sheet and they stand in its row: there they only say less.

/** What is left of the words, from all of them to the marks alone, and the marks drawn close. ./cohesive.css has each. */
export const MARKS = 3;
export const TIGHT = 4;

/** The least left to the chat's project and name, and to the tabs before the marks are drawn close. */
const TITLE_ROOM = 260;
const TABS_LEAST = 120;
const GAP = 8;

/** The first step at which `takes` leaves `need` in `row`; the marks close only where not even `TABS_LEAST` is left. */
export function fitOf(takes: (fit: number) => number, row: number, need: number): number {
  for (let fit = 0; fit < MARKS; fit++) if (row - takes(fit) >= need) return fit;
  return row - takes(MARKS) >= Math.min(need, TABS_LEAST) ? MARKS : TIGHT;
}

/** How wide the panel's tabs and its + are, all of them shown. */
function tabsWidth(bar: Element): number {
  const all = [...(bar.querySelector("[data-right-panel-tab-list] .w-max")?.children ?? [])]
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
      return (sheet ? at.width : right - at.left) + GAP;
    };
    const step = fitOf(takes, row.clientWidth, panel ? GAP + tabsWidth(panel) : TITLE_ROOM);
    const room = Math.ceil(takes(step));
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
  };
}
