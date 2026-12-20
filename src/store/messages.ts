import { defineMessages } from "@/i18n";

/** Texts of the stores' own toasts. */
export const storeMessages = defineMessages(
  {
    saveFailed: "Could not save your last change",
    saveAgain: "It is tried again by itself",
    duplicateName: (name: string) => `A workspace is already named "${name}"`,
  },
);
