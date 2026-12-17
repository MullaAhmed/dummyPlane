import { defaultLaunchOptions, launchAgent } from "@/agents/launchAgent";
import { viewportCenter } from "@/agents/placement";
import { arrive } from "@/canvas/arrive";
import { canvasStore } from "@/canvas/canvasStore";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { currentWorkArea } from "@/shell/lane";
import { showCanvas } from "./launchPreset";
import { agentPresetsMessages } from "./messages";

/**
 * A plugin a preset names that this PC lacks offers to install itself (docs/design/agent-presets.md, Missing items):
 * Claude Code's own `claude plugin install`, typed into a terminal in plain sight on the canvas, never in the
 * background, as an agent's install is (`installAgent`). Nothing else a preset lacks is installed by the app: a
 * carried server's missing command is only said.
 */

/** A plugin id as Claude names one (`name@marketplace`): only these letters reach the shell, and none starts an option. */
const PLUGIN_ID = /^[A-Za-z0-9][\w.-]*(@[A-Za-z0-9][\w.-]*)?$/;

/** What the terminal runs: an install for every project (a preset's), for this one alone, or an update (Settings › Plugins). */
export type PluginCommand = "install" | "installHere" | "update";
const COMMANDS: Record<PluginCommand, (plugin: string) => string> = {
  install: (plugin) => `claude plugin install ${plugin}`,
  installHere: (plugin) => `claude plugin install ${plugin} --scope local`,
  update: (plugin) => `claude plugin update ${plugin}`,
};

export const canInstallPlugin = (plugin: string): boolean => PLUGIN_ID.test(plugin);

/** Opens the install terminal of `plugin` in the middle of the canvas, with the keyboard. Its id, or null with the reason shown. */
export async function installPresetPlugin(plugin: string, what: PluginCommand = "install"): Promise<string | null> {
  const t = messages(agentPresetsMessages).missing;
  if (!canInstallPlugin(plugin)) return null;
  // From Settings, which is a tab of its own: the last canvas comes back, and the terminal opens there.
  if (!(await showCanvas())) {
    toastError(t.installNoCanvas);
    return null;
  }
  try {
    const center = viewportCenter(canvasStore.getState().view, currentWorkArea());
    const nodeId = await launchAgent("custom", { ...defaultLaunchOptions(), title: t.installTitle(plugin), command: COMMANDS[what](plugin), oneShot: true }, center);
    if (!nodeId) toastError(t.installNoCanvas);
    // Claude may ask something (the scope, a trust): the terminal comes into view with the keyboard.
    else arrive(nodeId);
    return nodeId;
  } catch (error) {
    toastError(t.installFailed, { error });
    return null;
  }
}
