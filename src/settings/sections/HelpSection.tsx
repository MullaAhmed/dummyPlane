import { useState } from "react";
import { FileText, LifeBuoy } from "lucide-react";
import { openLogDir } from "@/app/logs";
import { showShortcutsWindow } from "@/commands/shortcutsWindow";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { shellMessages } from "@/shell/messages";
import { showTroubleshooting } from "@/shell/troubleshoot";
import { LicencesDialog } from "../LicencesDialog";
import { settingsMessages } from "../messages";
import { ButtonRow, GroupBlock, SETTING_HINT, SettingRow, SettingsGroup } from "../parts";

/** Help: what dummyPlane sees on this PC, and its logs. */
export function HelpSection() {
  const t = useMessages(shellMessages).settings;
  const { hints, groups, shortcuts, licences } = useMessages(settingsMessages);
  const [noticesOpen, setNoticesOpen] = useState(false);
  return (
    <SettingsGroup label={groups.help} data-setting="help">
      <GroupBlock>
      <p className={SETTING_HINT}>{hints.help}</p>
      <ButtonRow>
        <Button variant="outline" size="sm" onClick={() => void showTroubleshooting()}>
          <LifeBuoy /> {t.troubleshoot}
        </Button>
        <Button variant="outline" size="sm" onClick={() => void openLogDir()}>
          <FileText /> {t.openLogs}
        </Button>
      </ButtonRow>
      </GroupBlock>
      <SettingRow
        data-setting="keyboard-shortcuts"
        label={shortcuts.label}
        labels={false}
        control={() => (
          <Button type="button" variant="outline" size="sm" onClick={() => showShortcutsWindow()}>
            {shortcuts.open}
          </Button>
        )}
      />
      {/* One row for every licence: dummyPlane's own notices here, and a way to the packages the Chat view's page lists itself. */}
      <SettingRow
        data-setting="licences"
        label={licences.label}
        hint={licences.hint}
        labels={false}
        control={() => (
          <Button type="button" variant="outline" size="sm" onClick={() => setNoticesOpen(true)}>
            {licences.view}
          </Button>
        )}
      />
      <LicencesDialog open={noticesOpen} onOpenChange={setNoticesOpen} />
    </SettingsGroup>
  );
}
