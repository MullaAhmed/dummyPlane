import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { CircleArrowDown } from "lucide-react";
import { checkForUpdate, setAutoUpdates, useUpdates } from "@/app/updates";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { shellMessages } from "@/shell/messages";
import { settingsMessages } from "../messages";
import { SettingRow, SettingsGroup, ToggleRow } from "../parts";

/**
 * Updates: the version this is, with a check now beside it, and the automatic checks. The version stands where a
 * person looks for updates (the Settings audit of 2026-12-11, STATE-03): it was only in Help's Troubleshooting dialog.
 */
export function UpdatesSection() {
  const t = useMessages(shellMessages).settings;
  const s = useMessages(settingsMessages);
  const autoUpdates = useUpdates((state) => state.auto);
  const available = useUpdates((state) => state.available?.version ?? null);
  // Asked once; unknown (no backend to ask, in a test) leaves the app's name alone.
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void getVersion().then(
      (found) => live && setVersion(found ?? null),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  return (
    <SettingsGroup label={s.groups.updates}>
      <SettingRow
        data-setting="app-version"
        label={s.version(version)}
        hint={s.versionState(available)}
        labels={false}
        control={({ describedBy }) => (
          <Button variant="outline" size="sm" aria-describedby={describedBy} onClick={() => void checkForUpdate({ manual: true })}>
            <CircleArrowDown /> {t.checkUpdates}
          </Button>
        )}
      />
      <ToggleRow data-setting="auto-updates" label={t.autoUpdates} hint={s.hints.autoUpdates} checked={autoUpdates} onCheckedChange={(on) => void setAutoUpdates(on)} />
    </SettingsGroup>
  );
}
