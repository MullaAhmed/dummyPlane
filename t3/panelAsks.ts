/**
 * What a chat's card asks the page's right panel to show: a file of its folder, or the changes of one of its turns.
 * One thing at a time, the last asked for; kept until the page can open it (the ChatRightPanel.tsx override).
 */
export type FileAsk = { environmentId: string; threadId: string; path: string; line?: number };
export type TurnAsk = { environmentId: string; threadId: string; runId: string };

export interface PanelOpener {
  file: (ask: FileAsk) => void;
  /** Whether the chat, once read, has that turn's changes; null when it could not be read. */
  holds: (ask: TurnAsk) => Promise<boolean | null>;
  turn: (ask: TurnAsk) => void;
}

/** `gone`: the chat was read and has no such turn. The page's own panel would show the newest turn in its place. */
export function panelAsks(gone: () => void) {
  let asked: FileAsk | TurnAsk | null = null;
  let latest: FileAsk | TurnAsk | null = null;
  let opener: PanelOpener | null = null;
  async function open() {
    if (!asked || !opener) return;
    const [ask, page] = [asked, opener];
    asked = null;
    if ("path" in ask) return page.file(ask);
    const holds = await page.holds(ask);
    // Something else was asked for meanwhile.
    if (latest !== ask) return;
    if (holds) page.turn(ask);
    else if (holds === false) gone();
  }
  return {
    ask(next: FileAsk | TurnAsk) {
      asked = latest = next;
      void open();
    },
    opens(page: PanelOpener) {
      opener = page;
      void open();
    },
  };
}
