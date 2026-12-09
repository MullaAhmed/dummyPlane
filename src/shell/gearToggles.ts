import { Bell, LayoutGrid, LocateFixed, Route, type LucideIcon } from "lucide-react";
import { setAutoArrange, useAutoArrange } from "@/app/autoArrangeSetting";
import { setFollowWaiting, useFollowWaiting } from "@/app/followWaitingSetting";
import { setModelRouterOn, useModelRouter } from "@/app/modelRouterSetting";
import { setNativeNotifications, useNativeNotifications } from "@/app/nativeNotifications";
import type { shellMessages } from "./messages";
import { arrangeShown } from "./arrangeShown";

/** The on/off settings that may have a row in the gear menu: its pool. */
export interface GearToggle {
  /** The key a saved layout names it by (src/menus/menus.ts). */
  readonly key: string;
  readonly label: (t: (typeof shellMessages)["settings"]) => string;
  readonly icon: LucideIcon;
  /** Reads the setting: a hook, called for every toggle at every render, in this order. */
  readonly useValue: () => boolean;
  readonly set: (on: boolean) => void;
}

/** In the order of the default menu: Auto-arrange, Go to agents that ask, Windows notifications, Model router. */
export const GEAR_TOGGLES: readonly GearToggle[] = [
  { key: "gear.autoArrange", label: (t) => t.autoArrange, icon: LayoutGrid, useValue: useAutoArrange, set: (on) => void setAutoArrange(on, arrangeShown) },
  { key: "gear.followWaiting", label: (t) => t.followWaiting, icon: LocateFixed, useValue: useFollowWaiting, set: (on) => void setFollowWaiting(on) },
  { key: "gear.nativeNotifications", label: (t) => t.nativeNotifications, icon: Bell, useValue: useNativeNotifications, set: (on) => void setNativeNotifications(on) },
  // On, every agent routes by level unless a terminal's or a Fleet's switch is set off; its levels' models are on the Settings page.
  { key: "gear.modelRouter", label: (t) => t.modelRouter, icon: Route, useValue: () => useModelRouter((s) => s.on), set: (on) => void setModelRouterOn(on) },
];
