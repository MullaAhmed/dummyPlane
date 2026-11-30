import { useEffect, useRef, useState } from "react";
import { onWidgetSnapshot, widgetDismiss, widgetFit, widgetGo, widgetState } from "@/ipc/widget";
import { useNow } from "@/lib/useNow";
import { CornerWidget } from "./CornerWidget";
import type { WidgetSnapshot, WidgetTarget } from "./snapshot";

/** Kept between minimizes, like the window's own size. */
const COLLAPSED_KEY = "dp.widget.collapsed";

const warn = (error: unknown) => console.warn("corner widget", error);

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function saveCollapsed(collapsed: boolean) {
  try {
    localStorage.setItem(COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch {
    // No storage: it opens as the list next time.
  }
}

/** The palette the main window wears, on this window's root: the tokens, Tailwind's `dark:` and the scrollbars. */
export function wearPalette(snapshot: Pick<WidgetSnapshot, "palette" | "scheme">, root: HTMLElement = document.documentElement) {
  if (!/^[a-z]+$/.test(snapshot.palette) || (snapshot.scheme !== "light" && snapshot.scheme !== "dark")) return;
  root.dataset.palette = snapshot.palette;
  root.dataset.theme = snapshot.scheme;
  root.style.colorScheme = snapshot.scheme;
}

/**
 * The widget window's page: it reads the last snapshot when it loads and takes each new one, wears the main
 * window's palette, and gives its window the size of its content. Its clicks go to Rust, which brings the main
 * window back and tells it where to go.
 */
export function WidgetApp() {
  const [snapshot, setSnapshot] = useState<WidgetSnapshot | null>(null);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const now = useNow(30_000);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    const listening = onWidgetSnapshot((next) => {
      if (alive) setSnapshot(next);
    });
    // Read once the listener is in place, so no snapshot falls between the two; one the event already brought is newer.
    listening
      .then(() => widgetState())
      .then((last) => {
        if (alive && last) setSnapshot((current) => current ?? last);
      })
      .catch(warn);
    return () => {
      alive = false;
      void listening.then((unlisten) => unlisten()).catch(warn);
    };
  }, []);

  useEffect(() => {
    if (snapshot) wearPalette(snapshot);
  }, [snapshot]);

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const fit = () => {
      const { width, height } = element.getBoundingClientRect();
      if (width > 0 && height > 0) void widgetFit(Math.ceil(width), Math.ceil(height)).catch(warn);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const go = (target?: WidgetTarget) => void widgetGo(target).catch(warn);
  const collapse = (next: boolean) => {
    setCollapsed(next);
    saveCollapsed(next);
  };

  return (
    <div ref={root} className="inline-block align-top">
      <CornerWidget snapshot={snapshot} now={now} collapsed={collapsed} onCollapsedChange={collapse} onGo={go} onDismiss={() => void widgetDismiss().catch(warn)} />
    </div>
  );
}
