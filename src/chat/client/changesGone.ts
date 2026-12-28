import { createElement } from "react";
import { FileX } from "lucide-react";
import { toast } from "sonner";
import { messages } from "@/i18n";
import { chatMessages } from "../messages";

/** "N files changed" was pressed for a turn whose changes are not there any more: said, and no other turn's are shown. */
export function sayChangesGone() {
  const { title, next } = messages(chatMessages).client.changesGone;
  toast(title, { description: next, icon: createElement(FileX, { className: "size-4", "aria-hidden": true }) });
}
