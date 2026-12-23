import { setCornerWidget, useCornerWidget } from "@/app/cornerWidgetSetting";
import { setFinishAlerts, useFinishAlerts } from "@/app/finishAlertsSetting";
import { setFollowWaiting, useFollowWaiting } from "@/app/followWaitingSetting";
import { setNativeNotifications, useNativeNotifications } from "@/app/nativeNotifications";
import { useMessages } from "@/i18n";
import { shellMessages } from "@/shell/messages";
import { settingsMessages } from "../messages";
import { SettingsGroup, ToggleRow } from "../parts";
import { NotificationHealth } from "./NotificationHealth";

/** Alerts: what tells you an agent asks or finishes. */
export function AlertsSection() {
  const t = useMessages(shellMessages).settings;
  const { hints, groups } = useMessages(settingsMessages);
  const nativeNotifications = useNativeNotifications();
  const followWaiting = useFollowWaiting();
  const finishAlerts = useFinishAlerts();
  const cornerWidget = useCornerWidget();
  return (
    <SettingsGroup label={groups.alerts}>
      <ToggleRow
        data-setting="native-notifications"
        label={t.nativeNotifications}
        hint={hints.nativeNotifications}
        checked={nativeNotifications}
        onCheckedChange={(on) => void setNativeNotifications(on)}
      />
      <NotificationHealth />
      <ToggleRow data-setting="follow-waiting" label={t.followWaiting} hint={hints.followWaiting} checked={followWaiting} onCheckedChange={(on) => void setFollowWaiting(on === true)} />
      <ToggleRow data-setting="finish-alerts" label={t.finishAlerts} hint={hints.finishAlerts} checked={finishAlerts} onCheckedChange={(on) => void setFinishAlerts(on === true)} />
      <ToggleRow data-setting="corner-widget" label={t.cornerWidget} hint={hints.cornerWidget} checked={cornerWidget} onCheckedChange={(on) => void setCornerWidget(on === true)} />
    </SettingsGroup>
  );
}
