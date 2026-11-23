import { FileText, LifeBuoy } from "lucide-react";
import { openLogDir } from "@/app/logs";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { shellMessages } from "@/shell/messages";
import { showTroubleshooting } from "@/shell/troubleshoot";
import { settingsMessages } from "../messages";
import { ButtonRow, SettingsGroup } from "../parts";

/** Help: what dummyPlane sees on this PC, and its logs. */
export function HelpSection() {
  const t = useMessages(shellMessages).settings;
  const hints = useMessages(settingsMessages).hints;
  return (
    <SettingsGroup>
      <p className="text-xs leading-4 text-dp-text-2">{hints.help}</p>
      <ButtonRow>
        <Button variant="outline" size="sm" onClick={() => void showTroubleshooting()}>
          <LifeBuoy /> {t.troubleshoot}
        </Button>
        <Button variant="outline" size="sm" onClick={() => void openLogDir()}>
          <FileText /> {t.openLogs}
        </Button>
      </ButtonRow>
    </SettingsGroup>
  );
}
