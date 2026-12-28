import { loadAgentsPanel } from "@/agents/agentsPanelState";
import { loadDefaultAgent } from "@/agents/defaultAgent";
import { loadElsewhereLinks } from "@/agents/elsewhere/links";
import { installFullAuto } from "@/agents/fullAutoStore";
import { loadFleetAgent } from "@/fleet/fleetAgent";
import { loadMenuLayout } from "@/menus/menuLayout";
import { loadProxyModels } from "@/modelProxy/models";
import { loadModelProxy } from "@/modelProxy/store";
import { loadNotifications } from "@/notifications/store";
import { loadArrangeLayout } from "./arrangeLayoutSetting";
import { loadAutoArrange } from "./autoArrangeSetting";
import { loadCornerWidget } from "./cornerWidgetSetting";
import { loadFinishAlerts } from "./finishAlertsSetting";
import { loadFollowWaiting } from "./followWaitingSetting";
import { loadKeepRunning } from "./keepRunning";
import { loadModelRouter } from "./modelRouterSetting";
import { loadNativeNotifications } from "./nativeNotifications";
import { loadSelectCopy } from "./selectCopySetting";
import { loadSubagentSettings } from "./subagentSettings";
import { loadThemeSettings } from "./theme";
import { loadUpdateSettings } from "./updates";

/**
 * Every setting the app reads at its start, all asked for at once: none needs another, and each keeps its default when
 * it cannot be read. One after the other they were some 25 trips to Rust before the first canvas, each longer the busier
 * the PC (bootSettings.test.ts counts the trips made one after another). One that must wait for another waits in its own loader.
 */
export async function loadBootSettings(): Promise<void> {
  await Promise.all([
    loadThemeSettings(),
    loadUpdateSettings(),
    loadNativeNotifications(),
    loadFollowWaiting(),
    loadFinishAlerts(),
    loadCornerWidget(),
    loadKeepRunning(),
    loadAutoArrange(),
    loadSelectCopy(),
    loadArrangeLayout(),
    loadMenuLayout(),
    loadFleetAgent(),
    loadDefaultAgent(),
    loadSubagentSettings(),
    loadModelRouter(),
    loadModelProxy(),
    // Not waited for: a proxy that does not answer would hold the start.
    void loadProxyModels(),
    // Off at every start: the window shows what Rust holds, and follows it.
    installFullAuto(),
    loadAgentsPanel(),
    loadNotifications(),
    loadElsewhereLinks(),
  ]);
}
