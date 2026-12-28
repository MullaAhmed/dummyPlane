// Which browser the page's right panel can show, and whether the app's took what the page asked to open. With the app's own
// browser on (Windows), the gate refuses every tab of the engine's and opens it in the app's (src/engine/clientGate.ts): the
// page knows a success only, so its panel stayed shut on each press. Read by the ChatRightPanel override and the patches of
// previewRuntime.ts and those that open a tab, through the bridge.

export interface Browsers {
  /** The app's own browser is laid over this page's panel (`./panelSlot.ts`). */
  native: boolean;
  /** This page is in a browser (web access), and the app's own is on in the PC's window: it cannot show here. */
  onPc: boolean;
  /** The thread is a chat with a card: the app's browser belongs to one. */
  card: boolean;
  /** The page's own browser, the engine's, can show. */
  engine: boolean;
}

export const browserHere = ({ native, onPc, card, engine }: Browsers): boolean => (native ? card : !onPc && engine);

export const ON_PC = "dummyPlane's own browser is on: it shows on the PC, in dummyPlane's window.";

/** Why no browser shows, where it is dummyPlane's doing. */
export const browserWhy = (native: boolean, onPc: boolean): string | undefined => (native ? "For a chat with a card on the canvas." : onPc ? ON_PC : undefined);

/** `took`: the gate's words for it, as the app said them. Any other refusal opened nothing. */
export const tookByApp = (error: unknown, native: boolean, took: string | null): boolean =>
  native && took !== null && typeof error === "object" && error !== null && (error as { message?: unknown }).message === took;
