import { useState, type KeyboardEvent } from "react";
import { ArrowDown, ArrowUp, Ellipsis } from "lucide-react";
import { AGENTS, defaultAgent } from "@/agents/catalog";
import { useAgents } from "@/agents/agentsStore";
import type { CommandContext } from "@/commands/command";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { hideRingKey, moveRingKey, moveToMore, pinToRing, showRingKey, type RingStep } from "@/menus/menuEdit";
import { resetMenu, resolveRing, ringOf, setMenuLayout, useMenuLayouts, type ResolvedRing, type SavedRing } from "@/menus/menuLayout";
import { menuDef, type MenuId } from "@/menus/menus";
import { menusMessages } from "@/menus/messages";
import { lineOf, type RingKind } from "@/radial/rings";
import { RingPreview } from "@/radial/RingPreview";
import { kindOfMenu, slotByKey } from "@/radial/ringSlots";
import { openSettings } from "../../settingsStore";
import { IconButton } from "@/shell/buttons";
import { DETAIL, DETAIL_PAGE } from "../../parts";
import { EDITOR_COLUMN, Group, nameOfKey, ResetBar } from "./shared";

const SAMPLE: CommandContext = { project: true, workspaceId: null, terminalCount: 1, terminalId: "sample", groupId: "sample", fleetId: "sample" };

type Where = "ring" | "more" | "hidden";

/** A name with its case and its articles aside. */
const bare = (text: string): string => text.trim().toLowerCase().replace(/\b(?:an?|the) /g, "");
/** Whether a chip's full name already ends on its ring word ("Start another agent" and "Other agent", "New terminal in a folder" and "In folder"): said again beside it, the word told nothing (COPY-03). */
const saysTheWord = (name: string, word: string): boolean => bare(name).endsWith(bare(word));

/** One chip of a ring: its name, its ring word or the rule it follows, and what can be done to it. A component of its own: a row defined inside the editor would be built anew each render and lose the keyboard's place. */
function RingRow({ menu, kind, ring, k, where, apply }: { menu: MenuId; kind: RingKind; ring: ResolvedRing; k: string; where: Where; apply: (step: RingStep) => void }) {
  const t = useMessages(menusMessages);
  const agents = useAgents((s) => s.agents);
  const name = nameOfKey(k);
  const slot = slotByKey(kind, k, SAMPLE);
  const word = slot ? lineOf(slot, SAMPLE)?.short : undefined;
  const rule = t.ring.rules[k]?.(AGENTS[defaultAgent(agents)].label);
  const move = (delta: -1 | 1) => apply(moveRingKey(ring, k, delta));
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // Alt+Up and Alt+Down move the focused row, as the buttons do.
    if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    move(event.key === "ArrowUp" ? -1 : 1);
  };
  return (
    <li data-menu-row={k} data-menu-of={menu} className="flex min-h-8 items-center gap-2 rounded-md px-2 py-1 hover:bg-dp-hover" onKeyDown={onKeyDown}>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className={cn("truncate text-(length:--text-ui) leading-5", where === "hidden" ? "text-dp-text-3" : "text-dp-text")}>{name}</span>
          {word && !saysTheWord(name, word) && !rule && (
            <span data-ring-word className="shrink-0 text-xs text-dp-text-2">
              {word}
            </span>
          )}
        </span>
        {rule && (
          <span data-ring-rule className="flex items-center gap-1 text-xs text-dp-text-2">
            {rule}
            {k === "launch.default" && (
              <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => void openSettings("agents")}>
                {t.ring.changeDefault}
              </Button>
            )}
          </span>
        )}
      </span>
      {where !== "hidden" && (
        <>
          <IconButton label={`${t.actions.up}: ${name}`} hint={t.actions.up} onClick={() => move(-1)}>
            <ArrowUp />
          </IconButton>
          <IconButton label={`${t.actions.down}: ${name}`} hint={t.actions.down} onClick={() => move(1)}>
            <ArrowDown />
          </IconButton>
        </>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label={t.actions.label(name)} hint={t.actions.label(name)}>
            <Ellipsis />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {where === "ring" ? (
            <DropdownMenuItem onSelect={() => apply(moveToMore(ring, k))}>{t.ring.toMore}</DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={() => apply(pinToRing(ring, k))}>{t.ring.toRing}</DropdownMenuItem>
          )}
          {where === "hidden" ? <DropdownMenuItem onSelect={() => apply(showRingKey(ring, k))}>{t.actions.show}</DropdownMenuItem> : <DropdownMenuItem onSelect={() => apply(hideRingKey(ring, k))}>{t.actions.hide}</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

/**
 * The editor of one ring: its live preview, drawn by the real dial and chips, then its chips in three groups: on the ring (in
 * clockwise order), in More, hidden (with the pool's entries, shown by Show). A step is a button, a row's ⋯, or Alt+Up and
 * Alt+Down on a row, and it redraws the preview at once. The ring holds 7 and More, or 8 with More empty: a step past that
 * is refused, in words.
 */
export function RingEditor({ menu }: { menu: MenuId }) {
  const t = useMessages(menusMessages);
  const layouts = useMenuLayouts();
  const kind = kindOfMenu(menu)!;
  const ring = ringOf(menu, layouts);
  const [refused, setRefused] = useState<string | null>(null);
  /** What a step moved to More to make room, and the layout that undoes it. */
  const [moved, setMoved] = useState<{ names: string; was: SavedRing | undefined } | null>(null);
  const places = ring.ring.length + (ring.more.length > 0 ? 1 : 0);
  const def = menuDef(menu);

  const apply = (step: RingStep, key?: string) => {
    if (!step) return;
    if ("refused" in step) {
      setMoved(null);
      setRefused(t.ring.full);
      return;
    }
    setRefused(null);
    // A ring holds 7 and More once More holds anything: a chip that no longer fits goes to More by itself. Say which, here.
    const after = resolveRing(def, step.saved);
    const made = ring.ring.filter((k) => k !== key && after.more.includes(k) && !after.ring.includes(k));
    setMoved(made.length > 0 ? { names: made.map(nameOfKey).join(", "), was: layouts[menu] as SavedRing | undefined } : null);
    void setMenuLayout(menu, step.saved);
  };
  const undo = () => {
    if (!moved) return;
    setMoved(null);
    void (moved.was ? setMenuLayout(menu, moved.was) : resetMenu(menu));
  };
  const row = (k: string, where: Where) => <RingRow key={k} menu={menu} kind={kind} ring={ring} k={k} where={where} apply={(step) => apply(step, k)} />;

  return (
    // Its own size container: where the editor is wide (a 1,440 px window), the preview stands beside the rows and stays
    // in view while they scroll, instead of over them with blank space on both sides (VIS-03); narrow, it leads them.
    <div className={DETAIL}>
    <div data-menu-editor={menu} className={DETAIL_PAGE}>
      <div className="flex flex-col gap-5 @3xl/detail:flex-row-reverse @3xl/detail:items-start @3xl/detail:gap-12">
      <div data-ring-preview-pane className="flex shrink-0 flex-col items-center gap-2 @3xl/detail:sticky @3xl/detail:top-0">
      <RingPreview kind={kind} />
      {moved && (
        <p role="status" data-ring-moved className="flex items-center justify-center gap-2 text-(length:--text-ui) leading-5 text-dp-text">
          {t.ring.movedToMore(moved.names)}
          <Button type="button" variant="ghost" size="sm" onClick={undo}>
            {t.undo}
          </Button>
        </p>
      )}
      </div>
      <div className={EDITOR_COLUMN}>
      <Group label={t.ring.onRing(places)}>
        {ring.ring.length === 0 ? <li className="px-2 text-xs text-dp-text-3">{t.none}</li> : ring.ring.map((k) => row(k, "ring"))}
      </Group>
      {refused && (
        <p role="status" data-ring-refused className="pb-4 text-(length:--text-ui) leading-5 text-dp-text">
          {refused}
        </p>
      )}
      {ring.more.length > 0 && (
        <Group label={t.ring.inMore}>
          {ring.more.map((k) => row(k, "more"))}
        </Group>
      )}
      {ring.hidden.length > 0 && (
        <Group label={t.groups.hidden}>
          {ring.hidden.map((k) => row(k, "hidden"))}
        </Group>
      )}
      <ResetBar menu={menu} />
      </div>
      </div>
    </div>
    </div>
  );
}
