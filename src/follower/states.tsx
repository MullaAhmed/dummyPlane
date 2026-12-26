import { useEffect, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import { Button } from "@/components/ui/button";
import { AccentButton } from "@/shell/buttons";
import { Logo } from "@/shell/Logo";
import { link } from "./boot";
import { linkStore } from "./link";
import { followerMessages } from "./messages";

function useSecondsTo(at: number | null): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (at === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [at]);
  return at === null ? 0 : Math.max(1, Math.ceil((at - now) / 1000));
}

function Screen({ title, why, note, children }: { title: string; why?: string; note?: string; children?: ReactNode }) {
  return (
    <main className="dp-ambient grid h-dvh w-screen place-items-center p-6 text-dp-text">
      <div role="status" className="flex max-w-md flex-col items-center gap-3 text-center">
        <Logo size={28} />
        <h1 className="text-base font-medium">{title}</h1>
        {why && <p className="text-(length:--text-ui) leading-5 text-dp-text-2">{why}</p>}
        {children}
        {note && <p className="text-xs text-dp-text-2 tabular-nums">{note}</p>}
      </div>
    </main>
  );
}

/** What stands in the app's place while this browser has nothing to show, and why. Null when it does. */
export function useStateScreen(hasSomething: boolean): ReactNode | null {
  const t = followerMessages.states;
  const now = useStore(linkStore);
  const seconds = useSecondsTo(now.state === "away" ? now.next : null);
  switch (now.state) {
    case "removed":
      return (
        <Screen title={t.removed} why={t.removedWhy}>
          <AccentButton onClick={() => location.assign("/pair")}>{t.pair}</AccentButton>
        </Screen>
      );
    case "chatsOnly":
      return (
        <Screen title={t.chatsOnly} why={t.chatsOnlyWhy}>
          <AccentButton onClick={() => location.assign("/")}>{t.toChats}</AccentButton>
        </Screen>
      );
    case "outdated":
      return (
        <Screen title={t.outdated} why={t.outdatedWhy}>
          <AccentButton onClick={() => location.reload()}>{t.reload}</AccentButton>
        </Screen>
      );
    case "away":
      if (hasSomething) return null;
      return (
        <Screen title={t.away} why={t.awayWhy} note={now.next === null ? t.trying : t.retryIn(seconds)}>
          <AccentButton onClick={() => link?.now()}>{t.retry}</AccentButton>
        </Screen>
      );
    default:
      return hasSomething ? null : <Screen title={now.state === "connecting" ? t.connecting : followerMessages.loading} />;
  }
}

/** Over what was last seen, while the PC cannot be reached: it says so, and that it tries again. */
export function AwayBand() {
  const t = followerMessages.states;
  const now = useStore(linkStore);
  const seconds = useSecondsTo(now.state === "away" ? now.next : null);
  if (now.state !== "away") return null;
  return (
    <div role="status" className="dp-glass-strong absolute top-[62px] left-1/2 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-xl py-2 pr-2 pl-4 text-(length:--text-ui) text-dp-text">
      <span className="min-w-0">
        <span className="font-medium">{t.away}.</span> <span className="text-dp-text-2">{t.awayShown}</span>{" "}
        <span className="text-dp-text-2 tabular-nums">{now.next === null ? t.trying : t.retryIn(seconds)}</span>
      </span>
      <Button size="sm" variant="outline" className="shrink-0" onClick={() => link?.now()}>
        {t.retry}
      </Button>
    </div>
  );
}
