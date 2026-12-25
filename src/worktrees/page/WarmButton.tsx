/** "Copy build files": the main checkout's compiled Rust dependencies copied into a worktree, only when the person asks. */
import { useEffect, useState } from "react";
import { Figures } from "@/components/Figures";
import { QuietButton } from "@/shell/buttons";
import { worktreeWarm, worktreeWarmStates, type Warm } from "@/ipc/worktree";
import { worktreesMessages as t } from "./messages";

/** The words beside the button: why it cannot, or how the copy stands. */
export function warmWords(warm: Warm): string | null {
  const m = t.warm;
  switch (warm.state) {
    case "ready":
    case "noRust":
      return null;
    case "elsewhere":
      return m.elsewhere;
    case "present":
      return m.present;
    case "copying":
      return m.copying(warm.left);
    case "copied":
      return m.copied;
    case "notCopied":
      return m.notCopied(warm.why);
  }
}

/** Shown in a project with Rust only: nothing at all for a worktree without a cargo workspace. */
export function WarmButton({ project, path }: { project: string; path: string }) {
  const [warm, setWarm] = useState<Warm | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void worktreeWarmStates(project, [path])
      .then(([state]) => live && state && setWarm(state))
      .catch(() => live && setWarm(null));
    return () => {
      live = false;
    };
  }, [project, path]);
  if (!warm || warm.state === "noRust") return null;
  const copy = async () => {
    setBusy(true);
    try {
      // Asked again while it copies: the same copy's state, a minute at most each time.
      let state = await worktreeWarm(project, path);
      while (state.state === "copying") {
        setWarm(state);
        state = await worktreeWarm(project, path);
      }
      setWarm(state);
    } catch (error) {
      setWarm({ state: "notCopied", why: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };
  const words = warmWords(warm);
  const can = warm.state === "ready" && !busy;
  return (
    <div data-warm={warm.state} className="flex flex-wrap items-center gap-2 text-xs leading-5">
      <QuietButton size="sm" disabled={!can} onClick={() => void copy()}>
        {busy ? t.warm.copyingNow : t.warm.button}
      </QuietButton>
      <span className="text-dp-text-2">
        <Figures text={words ?? t.warm.hint} />
      </span>
    </div>
  );
}
