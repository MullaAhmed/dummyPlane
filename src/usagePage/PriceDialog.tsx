import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { EngineConnection } from "@/engine/connection";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { AccentButton, QuietButton } from "@/shell/buttons";
import { usagePageMessages } from "./messages";
import { draftOf, isOwn, PRICE_FIELDS, priceChange, savePrices, usualPrice, type ModelPrices, type PriceField, type PricePatch, type PriceWrong } from "./prices";

/** The model a price is set for: as the page names it, and the ids the engine counts it under. */
export interface PricedModel {
  label: string;
  ids: readonly string[];
}

const FIELD_LABEL = "flex min-w-0 flex-col gap-1 text-(length:--text-ui) leading-5 text-dp-text";

/** The person's own price of one model, or the model it is counted as. `models`: the ids offered for the latter. `onSaved` has the page count again. */
export function PriceDialog({ model, prices, models, connection, onSaved, onClose }: { model: PricedModel; prices: ModelPrices; models: readonly string[]; connection: EngineConnection; onSaved: () => void; onClose: () => void }) {
  const t = useMessages(usagePageMessages).price;
  const [draft, setDraft] = useState(() => draftOf(model.ids, prices));
  const [wrong, setWrong] = useState<PriceWrong | null>(null);
  const [busy, setBusy] = useState(false);
  const form = useId();
  const offered = useId();
  const wrongId = useId();
  const counted = draft.countedAs.trim() !== "";
  const own = isOwn(model.ids, prices);

  const write = (field: keyof typeof draft, value: string) => {
    setWrong(null);
    setDraft((was) => ({ ...was, [field]: value }));
  };
  const save = async (patch: PricePatch) => {
    setBusy(true);
    try {
      await savePrices(connection, patch);
      onSaved();
      onClose();
    } catch (error) {
      toastError(t.notSaved, { error });
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const change = priceChange(model.ids, draft, prices);
    if ("wrong" in change) setWrong(change.wrong);
    else void save(change.patch);
  };
  const price = (field: PriceField) => (
    <label key={field} className={FIELD_LABEL}>
      {t.fields[field]}
      <Input
        data-price={field}
        inputMode="decimal"
        autoComplete="off"
        autoFocus={field === "input" && !counted}
        disabled={counted || busy}
        value={counted ? "" : draft[field]}
        placeholder={field === "input" || field === "output" ? "0.00" : t.asInput}
        aria-invalid={(wrong === "number" || (wrong === "missing" && (field === "input" || field === "output") && draft[field].trim() === "")) || undefined}
        aria-describedby={wrong ? wrongId : undefined}
        onChange={(event) => write(field, event.target.value)}
        className="font-mono"
      />
    </label>
  );
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent showCloseButton={false} data-price-dialog="" className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="break-words">{t.title(model.label)}</DialogTitle>
          <DialogDescription>{t.about}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form id={form} onSubmit={submit} className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-x-4 gap-y-3">{PRICE_FIELDS.map(price)}</div>
            <label className={FIELD_LABEL}>
              {t.countedAs}
              <Input data-price="countedAs" list={offered} autoComplete="off" spellCheck={false} disabled={busy} autoFocus={counted} value={draft.countedAs} placeholder={t.countedAsExample} aria-invalid={wrong === "circle" || undefined} aria-describedby={wrong ? wrongId : undefined} onChange={(event) => write("countedAs", event.target.value)} className="font-mono" />
              <span className="text-xs text-dp-text-2">{t.countedAsAbout}</span>
            </label>
            <datalist id={offered}>
              {models.map((id) => (
                <option key={id} value={id} />
              ))}
            </datalist>
            {wrong && (
              <p id={wrongId} role="alert" className="text-(length:--text-ui) leading-5 text-dp-danger">
                {t.wrong[wrong]}
              </p>
            )}
          </form>
        </DialogBody>
        <DialogFooter>
          {own && (
            <Button type="button" variant="ghost" size="lg" data-price-usual="" disabled={busy} onClick={() => void save(usualPrice(model.ids, prices))} className="mr-auto -ml-2 text-(length:--text-ui) text-dp-text-2 hover:text-dp-text">
              {t.usual}
            </Button>
          )}
          <QuietButton disabled={busy} onClick={onClose}>
            {t.cancel}
          </QuietButton>
          <AccentButton type="submit" form={form} size="lg" disabled={busy}>
            {t.save}
          </AccentButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
