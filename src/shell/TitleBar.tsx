import type { CSSProperties, ReactNode } from "react";
import { FLOAT_INSET, TITLE_BAR_BOTTOM, TITLE_BAR_HEIGHT, TITLE_BAR_TOP } from "./layout";
import { Logo } from "./Logo";
import { FullAutoMark } from "./FullAutoMark";
import { WindowControls } from "./WindowControls";

/**
 * The title bar: a floating rounded bar (`TITLE_BAR_HEIGHT` tall, a radius of half of it), `TITLE_BAR_TOP` from the
 * window's top and `FLOAT_INSET` from its sides, with the logo, `leading` (the project picker, or the app's name),
 * `center` (the search field), `trailing` (the usage and the count of agents working), the window buttons in its right
 * end.
 * Without `tabs` (Home, the status screens), three columns: the sides take at least their content's width and share the
 * rest equally, so the middle sits on the center of what the window buttons leave whenever the sides allow it.
 * With `tabs` (an open project's workspaces), one row: the project, its tabs, empty space, the search, the usage. Short
 * of room, it gives way in this order, each step before the next starts (the shrink factors): the search narrows to its
 * icon; the tabs scroll and list the cut ones in a menu (WorkspaceTabs), down to one tab's width; the usage falls to
 * its one figure nearest a limit (UsageMeter).
 * The window buttons are outside the columns and never shrink: whatever is too wide, never Minimize, Maximize or Close.
 * The strip round the bar, the bar, its columns and their two spacers carry Tauri's bare drag attribute: a click aimed
 * at them (the margins above and beside the bar included) moves the window, a double-click maximizes it; a click on any
 * button inside does not. The strip is not a surface: the canvas shows through it.
 */
export function TitleBar({ leading, tabs, center, trailing }: { leading: ReactNode; tabs?: ReactNode; center?: ReactNode; trailing?: ReactNode }) {
  const logo = (
    <span data-tauri-drag-region="" className="flex h-full items-center">
      <Logo />
    </span>
  );
  return (
    <div
      data-tauri-drag-region=""
      data-title-strip
      className="pointer-events-auto w-full shrink-0"
      // The places are index.css's ([data-title-strip]), from these: docked, it moves them (`./layout.ts`, Docked).
      style={{ "--dp-strip-h": `${TITLE_BAR_BOTTOM}px`, "--dp-strip-top": `${TITLE_BAR_TOP}px`, "--dp-strip-inset": `${FLOAT_INSET}px`, "--dp-bar-h": `${TITLE_BAR_HEIGHT}px` } as CSSProperties}
    >
      <div
        data-tauri-drag-region=""
        data-title-bar
        className="dp-glass-strong flex w-full items-stretch"
      >
        {tabs ? (
          <div data-tauri-drag-region="" data-title-columns className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden rounded-l-full pr-2 pl-3.5">
            <div className="flex h-full shrink-0 items-center gap-2">
              {logo}
              {leading}
            </div>
            <span aria-hidden className="h-4.5 w-px shrink-0 bg-dp-line" />
            {/* Down to one tab, the menu of the others and "+" (248 px), or to what they are when that is less. */}
            <div
              data-title-tabs
              className="flex h-full min-w-28 shrink-[1000] items-center supports-[width:calc-size(auto,size)]:min-w-[calc-size(max-content,min(size,15.5rem))]"
            >
              {tabs}
            </div>
            <div data-tauri-drag-region="" className="h-full min-w-4 flex-1" />
            {/* The search reads this width (SearchField): a field, then its icon alone. */}
            <div data-title-search className="@container/search flex w-65 min-w-7 shrink-[100000] justify-end">
              {center}
            </div>
            <div className="flex h-full min-w-0 items-center gap-2">{trailing}</div>
          </div>
        ) : (
          <div
            data-tauri-drag-region=""
            data-title-columns
            className="grid min-w-0 flex-1 items-center overflow-hidden rounded-l-full pl-3.5"
            style={{ gridTemplateColumns: "minmax(max-content, 1fr) minmax(0, auto) minmax(max-content, 1fr)" }}
          >
            <div className="flex h-full items-center gap-2">
              {logo}
              {leading}
              <div data-tauri-drag-region="" className="h-full flex-1" />
            </div>
            <div className="flex min-w-0 justify-center px-2">{center}</div>
            <div className="flex h-full items-center gap-2 pr-2">
              <div data-tauri-drag-region="" className="h-full flex-1" />
              {trailing}
            </div>
          </div>
        )}
        <FullAutoMark />
        <WindowControls />
      </div>
    </div>
  );
}
