// The notices of what dummyPlane is built from: the MIT text of the chat engine, whose source the engine and the Chat view come from.
import NOTICES from "../../THIRD-PARTY-NOTICES.md?raw";
import { askPage } from "@/chat/client/pageAsks";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMessages } from "@/i18n";
import { settingsMessages } from "./messages";

/** dummyPlane's own notices, and in its window a way to the packages the Chat view's page is built with, which the page lists. */
export function LicencesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useMessages(settingsMessages).licences;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t.label}</DialogTitle>
          <DialogDescription>{t.from}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <pre data-notices="" className="rounded-md bg-dp-surface p-3 text-xs whitespace-pre-wrap text-dp-text-2 select-text">{NOTICES}</pre>
        </DialogBody>
        {"__TAURI_INTERNALS__" in window && (
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                onOpenChange(false);
                askPage("licences");
              }}
            >
              {t.packages}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
