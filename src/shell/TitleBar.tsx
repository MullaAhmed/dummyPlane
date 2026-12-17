import type { ReactNode } from "react";
import { FLOAT_INSET, TITLE_BAR_BOTTOM, TITLE_BAR_HEIGHT, TITLE_BAR_TOP } from "./layout";
import { Logo } from "./Logo";
import { WindowControls } from "./WindowControls";

/**
 * The title bar: a floating rounded bar (`TITLE_BAR_HEIGHT` tall, a radius of half of it), `TITLE_BAR_TOP` from the
 * window's top and `FLOAT_INSET` from its sides, with the logo, `leading` (the project picker, or the app's name),
 * `center` (the search field), `trailing` (the usage and the count of agents working), the window buttons in its right
 * end. Three columns: the sides take at least their content's width and share the rest equally, so the middle sits on the
 * center of what the window buttons leave whenever the sides allow it, and shrinks rather than slide under the usage
 * meter on a narrow window. The window buttons are outside the columns and never shrink: on a window too narrow for
 * both sides (960 px with an update and a model limit), the trailing side is cut, never Minimize, Maximize or Close.
 * The strip round the bar, the bar, its columns and their two spacers carry Tauri's bare drag attribute: a click aimed
 * at them (the margins above and beside the bar included) moves the window, a double-click maximizes it; a click on any
 * button inside does not. The strip is not a surface: the canvas shows through it.
 */
export function TitleBar({ leading, center, trailing }: { leading: ReactNode; center?: ReactNode; trailing?: ReactNode }) {
  return (
    <div
      data-tauri-drag-region=""
      data-title-strip
      className="pointer-events-auto w-full shrink-0"
      style={{ height: TITLE_BAR_BOTTOM, paddingTop: TITLE_BAR_TOP, paddingInline: FLOAT_INSET }}
    >
      <div
        data-tauri-drag-region=""
        data-title-bar
        className="dp-glass-strong flex w-full items-stretch rounded-full"
        style={{ height: TITLE_BAR_HEIGHT }}
      >
        <div
          data-tauri-drag-region=""
          data-title-columns
          className="grid min-w-0 flex-1 items-center overflow-hidden rounded-l-full pl-3.5"
          style={{ gridTemplateColumns: "minmax(max-content, 1fr) minmax(0, auto) minmax(max-content, 1fr)" }}
        >
          <div className="flex h-full items-center gap-2">
            <span data-tauri-drag-region="" className="flex h-full items-center">
              <Logo />
            </span>
            {leading}
            <div data-tauri-drag-region="" className="h-full flex-1" />
          </div>
          <div className="flex min-w-0 justify-center px-2">{center}</div>
          <div className="flex h-full items-center gap-2 pr-2">
            <div data-tauri-drag-region="" className="h-full flex-1" />
            {trailing}
          </div>
        </div>
        <WindowControls />
      </div>
    </div>
  );
}
