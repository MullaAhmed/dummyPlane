import { useState } from "react";
import { Trash2 } from "lucide-react";
import { useUiRequest } from "@/commands/uiRequests";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import type { ClosedCanvas } from "@/store/closedCanvases";
import { useWorkspaces } from "@/store/workspaces";
import { IconButton } from "./buttons";
import { closedLine } from "./closedLine";
import { shellMessages } from "./messages";
import { deleteClosed, reopenCanvas, reopenFailed } from "./workspaceActions";

/** Whether the canvas's name or an agent's on it has every word. */
const matches = (canvas: ClosedCanvas, query: string) => {
  const text = [canvas.name, ...canvas.agents.map((agent) => agent.name)].join(" ").toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => text.includes(word));
};

/** "All closed canvases…" (the tab bar's +, the palette): every one, by name or by an agent on it; a pick opens it again. */
export function ClosedCanvases() {
  const t = useMessages(shellMessages);
  const closed = useWorkspaces((s) => s.closed);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  useUiRequest("closedCanvases", () => {
    setQuery("");
    setOpen(true);
    return true;
  });
  const shown = closed.filter((canvas) => matches(canvas, query));
  const pick = (id: string) => {
    setOpen(false);
    void reopenCanvas(id).catch(reopenFailed);
  };
  // The question takes the place of this window, one dialog at a time; the window is back once it is answered.
  const remove = async (canvas: ClosedCanvas) => {
    setOpen(false);
    await deleteClosed(canvas).catch((error: unknown) => toastError(t.tabs.deleteFailed, { error }));
    setOpen(true);
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent instant className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t.closed.title}</DialogTitle>
          <DialogDescription>{t.closed.description}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex max-h-[60vh] flex-col gap-2">
          <Input autoFocus value={query} placeholder={t.closed.search} aria-label={t.closed.search} onChange={(event) => setQuery(event.target.value)} />
          <div className="min-h-0 flex-1 overflow-y-auto">
            {shown.length === 0 && <p className="px-2 py-1 text-sm text-dp-text-2">{closed.length === 0 ? t.closed.none : t.closed.noMatch}</p>}
            <ul>
              {shown.map((canvas) => (
                <li key={canvas.id} className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    data-closed-canvas={canvas.id}
                    onClick={() => pick(canvas.id)}
                    className="h-auto min-w-0 flex-1 flex-col items-start gap-0.5 px-2 py-1.5 text-left font-normal"
                  >
                    <span className="w-full truncate text-sm text-dp-text">{canvas.name}</span>
                    <span className="w-full truncate text-xs text-dp-text-2">{closedLine(canvas)}</span>
                  </Button>
                  <IconButton label={t.closed.delete(canvas.name)} onClick={() => void remove(canvas)} className="size-7 shrink-0">
                    <Trash2 />
                  </IconButton>
                </li>
              ))}
            </ul>
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
