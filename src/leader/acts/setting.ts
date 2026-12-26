/** A setting a browser sets: the short list Rust knows too (`acts.rs`), each with the setter its row in Settings has. */
import { arrangeLayoutStore, setArrangeLayout } from "@/app/arrangeLayoutSetting";
import { autoArrangeStore, setAutoArrange } from "@/app/autoArrangeSetting";
import { cornerWidgetStore, setCornerWidget } from "@/app/cornerWidgetSetting";
import { finishAlertsStore, setFinishAlerts } from "@/app/finishAlertsSetting";
import { followWaitingStore, setFollowWaiting } from "@/app/followWaitingSetting";
import { nativeNotificationsStore, setNativeNotifications } from "@/app/nativeNotifications";
import { selectCopyStore, setSelectCopy } from "@/app/selectCopySetting";
import { currentPalette, setThemeChoice } from "@/app/theme";
import type { ActArgs, SettingKey, SettingValues } from "@/follower/actWire";
import { messages } from "@/i18n";
import { settingsMessages } from "@/settings/messages";
import { arrangeShown, arrangeShownIfAuto } from "@/shell/arrangeShown";
import { shellMessages } from "@/shell/messages";
import { actMessages as t } from "./messages";
import { Refused, type Asking } from "./run";
import { tellDone } from "./tell";

interface Setting<Value> {
  name: () => string;
  now: () => Value;
  set: (value: Value) => Promise<void>;
  /** The value in words. */
  said: (value: Value) => string;
}

const words = () => messages(shellMessages).settings;
const onOff = { said: (on: boolean) => (on ? t.told.settingOn : t.told.settingOff) };

const SETTINGS: { [Key in SettingKey]: Setting<SettingValues[Key]> } = {
  "ui.theme": { name: () => words().theme, now: currentPalette, set: setThemeChoice, said: (theme) => t.told.settingTo(words().palettes[theme]) },
  "ui.copyOnSelect": { name: () => messages(settingsMessages).copyOnSelect, now: () => selectCopyStore.getState().enabled, set: setSelectCopy, ...onOff },
  "canvas.autoArrange": { name: () => words().autoArrange, now: () => autoArrangeStore.getState().enabled, set: (on) => setAutoArrange(on, arrangeShown), ...onOff },
  "canvas.arrangeLayout": { name: () => words().arrangeLayout, now: () => arrangeLayoutStore.getState().layout, set: (layout) => setArrangeLayout(layout, arrangeShownIfAuto), said: (layout) => t.told.settingTo(words().arrangeLayouts[layout]) },
  "notifications.native": { name: () => words().nativeNotifications, now: () => nativeNotificationsStore.getState().enabled, set: setNativeNotifications, ...onOff },
  "notifications.follow": { name: () => words().followWaiting, now: () => followWaitingStore.getState().enabled, set: setFollowWaiting, ...onOff },
  "notifications.finish": { name: () => words().finishAlerts, now: () => finishAlertsStore.getState().enabled, set: setFinishAlerts, ...onOff },
  "notifications.cornerWidget": { name: () => words().cornerWidget, now: () => cornerWidgetStore.getState().enabled, set: setCornerWidget, ...onOff },
};

export async function setting({ key, value, was }: ActArgs["setting"], { browser }: Asking): Promise<void> {
  // Rust read the value as one of the key's own.
  const one = SETTINGS[key] as unknown as Setting<unknown>;
  if (one.now() === value) return;
  if (one.now() !== was) throw new Refused(t.settingChanged);
  await one.set(value);
  tellDone(browser, {
    workspaceId: "",
    what: one.name(),
    did: one.said(value),
    undo: () => {
      if (one.now() !== value) return { done: false, why: t.changedSince };
      void one.set(was);
      return { done: true };
    },
  });
}
