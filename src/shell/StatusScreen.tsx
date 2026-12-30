import { openLogDir } from "@/app/logs";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { AccentButton } from "./buttons";
import { shellMessages } from "./messages";
import { TitleBar } from "./TitleBar";
import { showTroubleshooting } from "./troubleshoot";

/** Where a full screen's few words stand (this one, the crash, a project that could not be read): under the flush bar, in the middle. */
export const CENTRED = "flex min-h-0 flex-1 flex-col items-center justify-center p-6";
/** Their pane: the background stays as it is round it (the user, 2026-12-30). As tall as its words, scrolling inside a short window. */
export const CENTRED_PANE = "dp-glass-strong flex max-h-full w-full max-w-lg flex-col items-center gap-3 overflow-y-auto rounded-xl px-8 py-6 text-center";

/** Reloading the interface runs the start again; the agents keep running in Rust and are found again. */
const reload = () => location.reload();

/**
 * Loading and error screens keep the title bar: the window stays movable and closable. A failed start is no dead
 * end: it says what failed in the app's words, then what to do, the actions, and the error's own text last, below them
 * (`errorDetail`): a person reads the way out before the program's words. The interface crash (`AppCrash`) reads the same.
 */
export function StatusScreen({
  message,
  detail,
  failed = false,
  retry = reload,
}: {
  message: string;
  detail?: string;
  failed?: boolean;
  retry?: () => void;
}) {
  const t = useMessages(shellMessages).statusScreen;
  return (
    <div data-docked="" className="dp-ambient flex h-screen flex-col">
      <TitleBar leading={<span className="text-(length:--text-ui) font-medium text-dp-text">dummyPlane</span>} />
      {failed ? (
        <div role="alert" className={CENTRED}>
          <div className={CENTRED_PANE}>
            <p className="text-base font-medium text-dp-text">{message}</p>
            <p className="text-(length:--text-ui) leading-5 text-dp-text-2">{t.next}</p>
            <div className="flex flex-wrap justify-center gap-2">
              <AccentButton onClick={retry}>{t.tryAgain}</AccentButton>
              <Button variant="outline" onClick={() => void openLogDir()} className="px-3 text-(length:--text-ui) font-normal">
                {t.openLogs}
              </Button>
              <Button variant="ghost" onClick={() => void showTroubleshooting()} className="px-3 text-(length:--text-ui) font-normal text-dp-text-2 hover:text-dp-text">
                {t.troubleshooting}
              </Button>
            </div>
            {detail && <p className="font-mono text-xs break-words text-dp-text-3">{detail}</p>}
          </div>
        </div>
      ) : (
        <div role="status" className={CENTRED}>
          <p className="dp-glass-strong rounded-xl px-8 py-4 text-sm text-dp-text-2">{message}</p>
        </div>
      )}
    </div>
  );
}
