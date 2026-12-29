import { useMessages } from "@/i18n";
import { setChatSetting, useChatSetting } from "../chatSettings";
import { settingsMessages } from "../messages";
import { SettingsGroup } from "../parts";
import { ChoiceRow, choicesOf } from "./ChoiceRow";

/** Clock: how every time the app shows is written, the Chat view's too. */
export function ClockGroup() {
  const { groups, timeFormat } = useMessages(settingsMessages);
  const format = useChatSetting("timestampFormat");
  return (
    <SettingsGroup label={groups.clock}>
      <ChoiceRow name="timestampFormat" label={timeFormat.label} hint={timeFormat.hint} value={format} choices={choicesOf(timeFormat.choices)} onChoose={(value) => setChatSetting("timestampFormat", value)} />
    </SettingsGroup>
  );
}
