/** A toast's way to the card that holds the conversation a switch was refused for (`./switchConversation.ts`). */
import { messages } from "@/i18n";
import { engineMessages } from "./messages";

export const offerCard = (card: string | undefined) => (card ? { action: { label: messages(engineMessages).resume.showCard, onClick: () => void import("@/canvas/arrive").then(({ showNode }) => showNode(card)) } } : {});
