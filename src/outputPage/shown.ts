/** What the Chat view's page is told of an output, and what it asks (`@/chat/client/outputs` answers, `t3/outputs.ts` asks). */
export interface ShownOutput {
  title: string;
  /** Its OpenUI Lang program, or Markdown. */
  ui: string;
  /** Who showed it, when that is another agent than the chat's own, and when it was last changed, in the app's words. */
  from?: string;
  updated?: string;
  /** The buttons already sent (`@/openui/sent`). */
  sent: string[];
  /** Its agent is there to hear a button. */
  hears: boolean;
}

/** `gone`: it is on no canvas any more. */
export type OutputState = ShownOutput | { gone: true };

/** The app's look, for an output drawn in the page: its palette, and the tokens the person changed. */
export interface OutputLook {
  palette: string;
  scheme: "dark" | "light";
  vars: Record<string, string>;
}

/** What a block may ask of the app; each is absent where nobody can answer (a browser of web access). */
export interface OutputDoors {
  send?: (message: string, label: string) => void;
  openTab?: () => void;
  showOnCanvas?: () => void;
  link: (url: string) => void;
  /** The raw answer of `read_output_image`, or its refusal. */
  image?: (path: string) => Promise<ArrayBuffer | number[]>;
}

export interface OutputView {
  id: string;
  /** Null while the app has not said it yet: its title alone. */
  state: OutputState | null;
  title: string;
  /** Drawn from the chat's own history, where the app says nothing of it (web access). */
  asShown?: boolean;
}
