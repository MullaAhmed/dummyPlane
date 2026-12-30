/**
 * What Fast, Ultracode and the others say of themselves, in every picker: the card's, the Edit panel's, the Chat view's page and
 * a paired browser. While sub-agents open as terminals (Settings > Agents) each Workflow that Ultracode asks for is refused and
 * sent to spawn_agent: it is said as what then comes of it.
 */
import { subagentSettingsStore, useSubagentSettings } from "@/app/subagentSettings";
import { messages, useMessages } from "@/i18n";
import { chatMessages } from "./messages";

export function switchWords(words = messages(chatMessages).field.switches, terminals: boolean = subagentSettingsStore.getState().terminals) {
  const { asCards, ...ultracode } = words.ultracode;
  return { ...words, ultracode: terminals ? { ...ultracode, does: asCards } : ultracode };
}

export const useSwitchWords = () => switchWords(useMessages(chatMessages).field.switches, useSubagentSettings((state) => state.terminals));
