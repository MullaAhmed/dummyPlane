import type { ReactNode } from "react";
import { toast, type ExternalToast } from "sonner";
import { messages } from "@/i18n";
import { shellMessages } from "@/shell/messages";
import { cutWhole } from "./cut";

/** The longest detail line a toast shows, in characters; the log keeps it whole. */
export const MAX_DETAIL = 160;

/** "AppError: ", "Error: ", "TypeError: ": the class name `String(error)` puts first. */
const CLASS_PREFIX = /^(?:[A-Z]\w*)?Error:\s*/;
/** Rust's and Windows' "(os error 3)": a code the user can do nothing with. */
const OS_CODE = /\s*\(os error -?\d+\)/gi;

/** The error's whole message, every line of it: what git or Rust said, as it said it. */
export function rawText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (typeof error === "object" && error !== null && "message" in error && typeof error.message === "string") return error.message;
  try {
    return String(error);
  } catch {
    return "";
  }
}

/**
 * What went wrong underneath, as a toast's last line shows it: the first line of the error's message, without the
 * class name `String()` puts first, the OS error code or a stack, at most MAX_DETAIL characters. Never a toast's
 * title: the title says in the app's words what failed (docs/design-system.md, Alerts).
 */
export function errorDetail(error: unknown): string {
  const line = rawText(error)
    .split(/\r?\n/)
    .map((part) => part.trim())
    .find((part) => part.length > 0 && !/^at\s/.test(part));
  const text = (line ?? "").replace(CLASS_PREFIX, "").replace(OS_CODE, "").trim();
  if (text === "" || text === "[object Object]" || text === "undefined" || text === "null") return "";
  return text.length > MAX_DETAIL ? `${cutWhole(text, MAX_DETAIL - 1).trimEnd()}…` : text;
}

/**
 * The whole error, to the log (console.warn reaches it, app/log.ts), under the title the user was shown: a toast's or
 * an inline problem's (`InlineProblem`) shows its first line only.
 */
export function logError(title: string, error: unknown) {
  console.warn(`${title}:`, error);
}

/** The line under an error toast's title: what to do next, then, once asked for or alone, the raw detail, in the code font. */
function description(next: string | undefined, detail: string): ReactNode {
  if (!next && !detail) return undefined;
  return (
    <>
      {next && <span className="block">{next}</span>}
      {detail && <span className="line-clamp-3 font-mono text-xs leading-4 break-words text-dp-text-3">{detail}</span>}
    </>
  );
}

export type ErrorToastOptions = Omit<ExternalToast, "description"> & {
  /** The error underneath: its detail shows under the title, quieter, and goes whole to the log. */
  error?: unknown;
  /** What the user can do now, when the app knows: one short sentence from the area's messages. */
  next?: string;
};

/**
 * The app's one error toast (docs/design-system.md, Alerts). `title` is a plain sentence from the area's
 * messages that says what failed, never the error itself: the error's text is Rust's or the OS's wording, so it
 * goes under the title as a detail, and whole to the log, where a user who sends it can be helped.
 *
 * It stays until it is closed, or the same failure replaces it: what failed was seen by nobody who looked away for four
 * seconds. Under the title stands one thing, what to do next, else the detail; with both, the detail waits behind "Details".
 */
export function toastError(title: string, { error, next, ...options }: ErrorToastOptions = {}) {
  if (error !== undefined) logError(title, error);
  const detail = error === undefined ? "" : errorDetail(error);
  // "Details" takes the action's place, so an error with an action of its own shows its detail at once.
  const folds = next !== undefined && detail !== "" && options.action === undefined;
  const t = messages(shellMessages).toasts;
  const show = (open: boolean): string | number =>
    toast.error(title, {
      id: `error:${title}`,
      duration: Infinity,
      closeButton: true,
      // Given even when there is none: sonner merges a toast into the one it replaces, which would keep the last one's.
      action: folds
        ? {
            label: open ? t.hideDetails : t.details,
            onClick: (event) => {
              // It opens in place: without this the press closes the toast, as every other action does.
              event.preventDefault();
              show(!open);
            },
          }
        : undefined,
      ...options,
      description: description(next, folds && !open ? "" : detail),
    });
  return show(false);
}
