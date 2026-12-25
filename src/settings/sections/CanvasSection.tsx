import { ARRANGE_LAYOUTS, readArrangeLayout } from "@/agents/arrangeLayout";
import { setArrangeLayout, useArrangeLayout } from "@/app/arrangeLayoutSetting";
import { setAutoArrange, useAutoArrange } from "@/app/autoArrangeSetting";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMessages } from "@/i18n";
import { arrangeShown, arrangeShownIfAuto } from "@/shell/arrangeShown";
import { shellMessages } from "@/shell/messages";
import { settingsMessages } from "../messages";
import { SettingRow, SettingsGroup, ToggleRow } from "../parts";

/**
 * Canvas: how Arrange lays it out. The scene's files (export, import, PNG) are no setting: they act on one canvas, so
 * they stand with it, in a canvas tab's menu, and in the palette's Scene commands.
 */
export function CanvasSection() {
  const t = useMessages(shellMessages).settings;
  const s = useMessages(settingsMessages);
  const autoArrange = useAutoArrange();
  const arrangeLayout = useArrangeLayout();
  return (
    <SettingsGroup label={s.groups.canvas}>
      <ToggleRow data-setting="auto-arrange" label={t.autoArrange} hint={s.hints.autoArrange} checked={autoArrange} onCheckedChange={(on) => void setAutoArrange(on, arrangeShown)} />
      {/* The shape Arrange, a group's Arrange and Auto-arrange give the canvas. */}
      <SettingRow
        data-setting="arrange-layout"
        label={t.arrangeLayout}
        hint={s.hints.arrangeLayout}
        control={({ id, describedBy }) => (
          <Select value={arrangeLayout} onValueChange={(value) => void setArrangeLayout(readArrangeLayout(value), arrangeShownIfAuto)}>
            <SelectTrigger id={id} size="sm" aria-describedby={describedBy} className="w-auto max-w-56 min-w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ARRANGE_LAYOUTS.map((layout) => (
                <SelectItem key={layout} value={layout}>
                  {t.arrangeLayouts[layout]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      />
    </SettingsGroup>
  );
}
