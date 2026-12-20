import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { QuietButton } from "@/shell/buttons";
import type { Offer, Offers } from "../ipc";
import { Holds } from "./Holds";
import { worktreesMessages as t } from "./messages";
import type { WorktreesRead } from "./useWorktrees";
import { mayGoFor } from "./view";

/**
 * The one way to a removal: exactly the worktrees picked, each with what git does not have of it and what becomes of
 * that. Cancel has the keyboard first. `yes` gets the very offers drawn here, which the app then checks again.
 */
export function RemoveDialog({ chosen, offers, sizes, yes, close }: { chosen: Offer[]; offers: Offers; sizes: WorktreesRead["sizes"]; yes: (chosen: Offer[]) => void; close: () => void }) {
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent showCloseButton={false} data-remove-worktrees=""
        // The list can be scrolled by keyboard, so it would be first: the safe answer is.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancel.current?.focus();
        }}
        className="flex max-h-[85vh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t.confirm.title(chosen.length)}</DialogTitle>
          <DialogDescription>{t.confirm.body}</DialogDescription>
        </DialogHeader>
        <ul tabIndex={0} aria-label={t.tabs.list} className="-mx-1 flex min-h-0 flex-col gap-2 overflow-y-auto rounded-md px-1 outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70">
          {chosen.map((offer) => (
            <li key={offer.path} data-removes={offer.name} className="flex shrink-0 flex-col gap-2 rounded-lg border border-dp-line p-3">
              <div className="flex flex-col gap-0.5">
                <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-(length:--text-ui) leading-5">
                  <span className="font-medium text-dp-text">{offer.name}</span>
                  {offer.branch && <span className="min-w-0 font-mono text-xs break-all text-dp-text-2">{offer.branch}</span>}
                </p>
                <p className="text-xs leading-4 text-dp-text-2">{mayGoFor(offer, offers.main)}</p>
              </div>
              <Holds offer={offer} keptFolder={offers.keptFolder} size={sizes[offer.path]} />
            </li>
          ))}
        </ul>
        <DialogFooter>
          <QuietButton ref={cancel} onClick={close}>{t.confirm.cancel}</QuietButton>
          <Button
            variant="destructive"
            size="lg"
            onClick={() => {
              close();
              yes(chosen);
            }}
          >
            {t.confirm.yes(chosen.length)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
