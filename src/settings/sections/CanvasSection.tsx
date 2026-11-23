import { Download, ImageDown, Upload } from "lucide-react";
import { ARRANGE_LAYOUTS, readArrangeLayout } from "@/agents/arrangeLayout";
import { setArrangeLayout, useArrangeLayout } from "@/app/arrangeLayoutSetting";
import { setAutoArrange, useAutoArrange } from "@/app/autoArrangeSetting";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMessages } from "@/i18n";
import { arrangeShown, arrangeShownIfAuto } from "@/shell/arrangeShown";
import { shellMessages } from "@/shell/messages";
import { exportCurrentPng, exportCurrentScene, importIntoScene } from "@/shell/sceneActions";
import { settingsMessages } from "../messages";
import { ButtonRow, SettingRow, SettingsGroup, ToggleRow } from "../parts";

/** Canvas: how Arrange lays it out, and the scene's files. What they act on is the canvas on screen, under the page. */
export function CanvasSection() {
  const t = useMessages(shellMessages).settings;
  const s = useMessages(settingsMessages);
  const autoArrange = useAutoArrange();
  const arrangeLayout = useArrangeLayout();
  return (
    <>
      <SettingsGroup label={s.groups.layout}>
        <ToggleRow data-setting="auto-arrange" label={t.autoArrange} hint={s.hints.autoArrange} checked={autoArrange} onCheckedChange={(on) => void setAutoArrange(on, arrangeShown)} />
        {/* The shape Arrange, a group's Arrange and Auto-arrange give the canvas. */}
        <SettingRow
          data-setting="arrange-layout"
          label={t.arrangeLayout}
          hint={s.hints.arrangeLayout}
          control={({ id, describedBy }) => (
            <Select value={arrangeLayout} onValueChange={(value) => void setArrangeLayout(readArrangeLayout(value), arrangeShownIfAuto)}>
              <SelectTrigger id={id} size="sm" aria-describedby={describedBy} className="w-36">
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
      <SettingsGroup label={t.scene}>
        <ButtonRow>
          <Button variant="outline" size="sm" onClick={() => void exportCurrentScene()}>
            <Download /> {t.exportScene}
          </Button>
          <Button variant="outline" size="sm" onClick={() => void importIntoScene()}>
            <Upload /> {t.importScene}
          </Button>
          <Button variant="outline" size="sm" onClick={() => void exportCurrentPng()}>
            <ImageDown /> {t.exportPng}
          </Button>
        </ButtonRow>
      </SettingsGroup>
    </>
  );
}
