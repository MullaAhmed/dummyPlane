import { FileText, LifeBuoy } from "lucide-react";
import { openLogDir } from "@/app/logs";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { shellMessages } from "@/shell/messages";
import { showTroubleshooting } from "@/shell/troubleshoot";
import { settingsMessages } from "../messages";
import { ButtonRow, GroupBlock, SETTING_HINT, SettingsGroup } from "../parts";

/** Help: what dummyPlane sees on this PC, and its logs. */
export function HelpSection() {
  const t = useMessages(shellMessages).settings;
  const { hints, groups } = useMessages(settingsMessages);
  return (
    <SettingsGroup label={groups.help}>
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
    </SettingsGroup>
  );
}
