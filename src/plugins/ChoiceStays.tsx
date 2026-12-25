import { useMessages } from "@/i18n";
import { SETTING_HINT } from "@/settings/parts";
import { pluginsMessages } from "./messages";

/** Under "This project": the CLI can set a project's own choice but not take it back to "as every project". */
export function ChoiceStays() {
  const t = useMessages(pluginsMessages);
  return <p data-choice-stays className={`${SETTING_HINT} px-3 py-2`}>{t.choiceStays}</p>;
}
