import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { call } from "./invoke";
import type { WidgetSnapshot, WidgetTarget } from "@/widget/snapshot";

/**
 * The corner widget's commands (src-tauri/src/widget.rs). The main window hands Rust what the widget shows and is
 * told where to go when a row is clicked; the widget reads what it shows, asks for its size and says what was clicked.
 */

/** From the main window: what the widget shows now. */
export const widgetSnapshot = (snapshot: WidgetSnapshot) => call<void>("widget_snapshot", { snapshot });

/** From the main window: the setting "Corner widget while minimized". */
export const widgetSetEnabled = (enabled: boolean) => call<void>("widget_set_enabled", { enabled });

/** From the widget: the last snapshot, null before the main window handed one. */
export const widgetState = () => call<WidgetSnapshot | null>("widget_state");

/** From the widget: the main window comes back, on `target` when there is one. */
export const widgetGo = (target?: WidgetTarget) => call<void>("widget_go", { target: target ?? null });

/** From the widget: its close button. Hidden until the main window is minimized again. */
export const widgetDismiss = () => call<void>("widget_dismiss");

/** From the widget: its content's size, in CSS pixels. */
export const widgetFit = (width: number, height: number) => call<void>("widget_fit", { width, height });

/** In the widget: each new snapshot. */
export function onWidgetSnapshot(handler: (snapshot: WidgetSnapshot) => void): Promise<UnlistenFn> {
  return listen<WidgetSnapshot>("widget-snapshot", (event) => handler(event.payload));
}

/** In the main window: a row of the widget was clicked; the window is already back. */
export function onWidgetGo(handler: (target: unknown) => void): Promise<UnlistenFn> {
  return listen<unknown>("widget-go", (event) => handler(event.payload));
}
