import { windowNow, type ContextWindow } from "@/agents/engineModels";
import { chatMessages } from "@/chat/messages";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMessages } from "@/i18n";
import { keepCanvasFocus } from "./PanelAction";

/** A chat's context window, under Fast and Ultracode, for a model with more than one: its sizes side by side, the one it runs with marked. */
export function ContextWindowRow({ windows, chosen, onPick }: { windows: readonly ContextWindow[]; chosen?: string; onPick: (id: string) => void }) {
  const { name, does } = useMessages(chatMessages).field.switches.contextWindow;
  const now = windowNow(windows, chosen);
  return (
    <div data-context-window={now} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 py-1">
      <span className="truncate text-(length:--text-ui) leading-5 text-dp-text">{name}</span>
      {/* One is always chosen: pressing the one in force keeps it. */}
      <ToggleGroup type="single" size="xs" variant="choice" spacing={0.5} aria-label={name} value={now} onValueChange={(next) => next && onPick(next)}>
        {windows.map((one) => (
          <ToggleGroupItem key={one.id} value={one.id} onMouseDown={keepCanvasFocus}>
            {one.name}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <p className="col-span-2 text-xs leading-4 text-dp-text-3">{does}</p>
    </div>
  );
}
