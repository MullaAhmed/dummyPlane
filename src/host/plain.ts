// A page with no dummyPlane behind it. What a browser can do itself is done; events never come; the window has nothing to
// move; everything else is refused, saying what was asked.
import type { Host, HostWindow, InvokeArgs, InvokeOptions } from "./types";

/** A refusal shaped like Rust's `AppError`, so `call` turns it into the app's own error. */
const refused = (what: string) => Promise.reject({ kind: "io", message: `${what} needs dummyPlane's own window` });
const nothingToStop = () => Promise.resolve(() => undefined);

const pageWindow: HostWindow = {
  close: () => refused("closing the window"),
  minimize: () => refused("minimizing the window"),
  toggleMaximize: () => refused("maximizing the window"),
  isMaximized: () => Promise.resolve(false),
  isFocused: () => Promise.resolve(document.hasFocus()),
  setTitle: (title) => Promise.resolve(void (document.title = title)),
  setFocus: () => Promise.resolve(window.focus()),
  unminimize: () => Promise.resolve(),
  requestUserAttention: () => Promise.resolve(),
  onCloseRequested: nothingToStop,
  onResized: nothingToStop,
};

/** The schemes Tauri's opener allows: nothing else is followed. */
const WEB_LINK = /^(https?|mailto|tel):/i;

/** `answer` stands for the commands a caller can serve; without one, every command is refused. */
export function plainHost(answer?: (command: string, args?: InvokeArgs, options?: InvokeOptions) => Promise<unknown>): Host {
  return {
    invoke: <T>(command: string, args?: InvokeArgs, options?: InvokeOptions) => (answer ? (answer(command, args, options) as Promise<T>) : refused(`"${command}"`)),
    listen: nothingToStop,
    createChannel: () => ({ onmessage: () => undefined }),
    openUrl: (url) => {
      const link = String(url);
      if (!WEB_LINK.test(link)) return refused(`opening ${link}`);
      window.open(link, "_blank", "noopener,noreferrer");
      return Promise.resolve();
    },
    revealItemInDir: () => refused("showing a file in its folder"),
    open: () => refused("picking a file or folder"),
    save: () => refused("saving a file"),
    getCurrentWindow: () => pageWindow,
    check: () => refused("updating the app"),
    getVersion: () => refused("the app's version"),
    setZoom: () => refused("zooming the window"),
    // Warnings and errors are on the console already, and writing them there again would come back here.
    log: (level, message) => Promise.resolve(level === "info" ? console.info(message) : undefined),
  };
}
