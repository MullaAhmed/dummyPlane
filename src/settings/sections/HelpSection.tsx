import { ChevronRight, FileText, LifeBuoy } from "lucide-react";
// The notices of what dummyPlane is built from: the MIT text of the chat engine, whose source the engine and the Chat view come from.
import NOTICES from "../../../THIRD-PARTY-NOTICES.md?raw";
import { openLogDir } from "@/app/logs";
import { askPage } from "@/chat/client/pageAsks";
import { showShortcutsWindow } from "@/commands/shortcutsWindow";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { shellMessages } from "@/shell/messages";
import { showTroubleshooting } from "@/shell/troubleshoot";
import { settingsMessages } from "../messages";
import { ButtonRow, GroupBlock, SETTING_HINT, SettingRow, SettingsGroup } from "../parts";

/** Help: what dummyPlane sees on this PC, and its logs. */
export function HelpSection() {
  const t = useMessages(shellMessages).settings;
  const { hints, groups, shortcuts, packageLicences } = useMessages(settingsMessages);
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
      {/* The packages of the Chat view's page are listed by the page, which shows the list over the chat. */}
      {"__TAURI_INTERNALS__" in window && (
        <SettingRow
          data-setting="package-licences"
          label={packageLicences.label}
          hint={packageLicences.hint}
          labels={false}
          control={() => (
            <Button type="button" variant="outline" size="sm" onClick={() => askPage("licences")}>
              {packageLicences.view}
            </Button>
          )}
        />
      )}
      <GroupBlock>
        <details data-licences="">
          {/* The app's own chevron, not the browser's triangle. */}
          <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-sm text-(length:--text-ui) text-dp-text outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70 [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden className="size-4 shrink-0 text-dp-text-3 [[open]>summary>&]:rotate-90" />
            {groups.licences}
          </summary>
          <p className={SETTING_HINT}>{hints.licences}</p>
          <pre className="mt-2 max-h-80 overflow-auto rounded-md bg-dp-surface p-3 text-xs whitespace-pre-wrap text-dp-text-2">{NOTICES}</pre>
        </details>
      </GroupBlock>
    </SettingsGroup>
  );
}
