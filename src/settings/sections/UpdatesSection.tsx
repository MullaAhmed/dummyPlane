import { CircleArrowDown } from "lucide-react";
import { checkForUpdate, setAutoUpdates, useUpdates } from "@/app/updates";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { shellMessages } from "@/shell/messages";
import { settingsMessages } from "../messages";
import { ButtonRow, SettingsGroup, ToggleRow } from "../parts";

/** Updates: the automatic checks, and one now. */
export function UpdatesSection() {
  const t = useMessages(shellMessages).settings;
  const hints = useMessages(settingsMessages).hints;
  const autoUpdates = useUpdates((s) => s.auto);
  return (
    <SettingsGroup>
      <ToggleRow data-setting="auto-updates" label={t.autoUpdates} hint={hints.autoUpdates} checked={autoUpdates} onCheckedChange={(on) => void setAutoUpdates(on)} />
      <ButtonRow>
        <Button variant="outline" size="sm" onClick={() => void checkForUpdate({ manual: true })}>
          <CircleArrowDown /> {t.checkUpdates}
        </Button>
      </ButtonRow>
    </SettingsGroup>
  );
}
