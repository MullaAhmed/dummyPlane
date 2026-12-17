import { useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { toastError } from "@/lib/errorToast";
import { useCanvas } from "@/canvas/canvasStore";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { messages, useMessages } from "@/i18n";
import { useFleetTypeChoices } from "@/fleetTypes/choice";
import { fleetTypesMessages } from "@/fleetTypes/messages";
import type { CommandContext } from "@/commands/command";
import { ICONS } from "@/commands/icons";
import { CommandItem } from "@/menus/CommandItem";
import { commandVisible, MenuRows } from "@/menus/MenuRows";
import { useMenuEntries } from "@/menus/useMenuEntries";
import { uiStore } from "@/store/ui";
import { shellMessages } from "@/shell/messages";
import { workspacesStore } from "@/store/workspaces";
import { agentsStore, isAvailable, useAgents } from "./agentsStore";
import { AGENTS, AGENTS_WITHOUT_OPTIONS, launchOrder } from "./catalog";
import { noteLaunched } from "./defaultAgent";
import { arrangeAs } from "./arrangeAs";
import { arrangeLayoutStore } from "@/app/arrangeLayoutSetting";
import { ARRANGE_LAYOUTS, type ArrangeLayout } from "./arrangeLayout";
import { layoutShown } from "./groupLayoutNow";
import { agentsMessages } from "./messages";
import { addAgentToGroup, isNest, setGroupPantheon } from "./groups";
import { NamesMenu } from "./NamesMenu";
import { fleetNeeds, noFleetCli } from "@/fleet/cliNames";
import { addFleetToGroup } from "@/fleet/fleets";
import { SpecialityMenu } from "./SpecialityMenu";

/** "Arrange" > a layout: the group's members inside its frame, in the shown workspace, in that layout this once; the setting stays. */
function arrangeGroupAs(groupId: string, layout: ArrangeLayout) {
  const workspaceId = workspacesStore.getState().activeId;
  if (workspaceId) arrangeAs(workspaceId, { kind: "group", id: groupId }, layout);
}

/**
 * "Arrange"'s layouts, the one the group stands in ticked (./groupLayoutNow.ts), never the canvas's setting; none for a
 * group that keeps none. Read as the submenu opens: it renders only then.
 */
function GroupLayouts({ groupId }: { groupId: string }) {
  const layouts = useMessages(shellMessages).settings.arrangeLayouts;
  const workspaceId = workspacesStore.getState().activeId;
  const ticked = workspaceId ? layoutShown(workspaceId, { kind: "group", id: groupId }, arrangeLayoutStore.getState().layout).layout : null;
  return (
    <DropdownMenuRadioGroup value={ticked ?? ""}>
      {ARRANGE_LAYOUTS.map((layout) => (
        <DropdownMenuRadioItem key={layout} value={layout} onSelect={() => arrangeGroupAs(groupId, layout)}>
          {layouts[layout]}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}

/** "Link a Fleet" of a group, Generic without a type id; a failure is said as the other creations say it. */
function linkFleetOfType(groupId: string, fleetTypeId?: string) {
  void (fleetTypeId ? addFleetToGroup(groupId, fleetTypeId) : addFleetToGroup(groupId)).catch((error: unknown) =>
    toastError(messages(agentsMessages).fleetFailed, { error }),
  );
}

/**
 * The menu of a group: the `⌄` of its label on the canvas, or `trigger`, the ⋯ of its header in the agents panel.
 */
export function GroupMenu({ groupId, trigger }: { groupId: string; trigger?: ReactElement }) {
  const t = useMessages(agentsMessages);
  const fleetTypesText = useMessages(fleetTypesMessages);
  // The repo's fleet types: with none, "Link a Fleet" links a Generic fleet at once, as it always did.
  const fleetTypes = useFleetTypeChoices();
  const [open, setOpen] = useState(false);
  // Rename hands the keyboard to the label's name field once the menu has closed: focus must not come back then.
  const renaming = useRef(false);
  const agents = useAgents((s) => s.agents);
  const noFleet = useAgents((s) => noFleetCli(s.agents, s.loaded));
  const speciality = useCanvas((s) => s.frames.find((f) => f.id === groupId)?.group?.speciality);
  const pantheon = useCanvas((s) => s.frames.find((f) => f.id === groupId)?.group?.pantheon);
  // Only the agents found on this machine, as in the list of the ring's and the palette's Add agent (./GroupAgentMenu.tsx).
  const addable = launchOrder(agents, AGENTS_WITHOUT_OPTIONS).filter((id) => isAvailable(agents, id));
  // A group of groups (./nests.ts): its name, its Arrange, its Ungroup, and what acts on its groups' agents; nothing that
  // adds to it, links it or folds it. Read when the menu renders, as it opens.
  const nest = open && isNest(groupId);
  // Its rows are commands of the registry for this group (src/commands/catalog/current.ts); a nest takes only its own.
  const ctx = useMemo<CommandContext>(
    () => ({ project: true, workspaceId: workspacesStore.getState().activeId, terminalCount: 0, terminalId: null, groupId }),
    // Read again each time it opens: the shown workspace may have changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [groupId, open],
  );
  const entries = useMenuEntries("menu.group");
  /** One key of the menu: a command of the registry, or one of its submenus. */
  const render = (key: string): ReactNode => {
    switch (key) {
      case "group.addAgent":
        return (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
              <ICONS.addAgent />
              {t.groupMenu.addAgent}
            </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {addable.map((id) => {
                  const meta = AGENTS[id];
                  return (
                    <DropdownMenuItem
                      key={id}
                      onSelect={() => {
                        noteLaunched(id);
                        void addAgentToGroup(groupId, id).catch((error: unknown) =>
                          toastError(messages(agentsMessages).launchFailed, { error, next: messages(agentsMessages).launchNext }),
                        );
                      }}
                    >
                      <meta.Icon /> {meta.label}
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
        );
      // Its members inside its frame in a layout of the list, this once (the tree: who opened whom, downward, src/agents/arrangeTree.ts); one undo.
      // The layout it stands in ticked (`GroupLayouts`).
      case "group.arrange":
        return (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <ICONS.arrange />
              {t.groupMenu.arrange}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent data-arrange-layouts>
              <GroupLayouts groupId={groupId} />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        );
      // After the menu has closed, so its focus handling leaves the name field alone.
      case "group.rename":
        return (
          <CommandItem
            id={key}
            ctx={ctx}
            before={() => {
              renaming.current = true;
            }}
            run={() => requestAnimationFrame(() => uiStore.getState().setRenamingGroup(groupId))}
          />
        );
      // A group of groups links no Fleet (./nests.ts): its groups do, each.
      case "group.linkFleet":
        return noFleet ? (
            // No installed CLI runs a Fleet: said on the row, in words, where a click would only be refused.
            <DropdownMenuItem disabled data-fleet-needs className="flex-col items-start gap-0">
              <span className="flex items-center gap-2">
                <ICONS.linkFleet />
                {t.groupMenu.linkFleet}
              </span>
              <span className="text-(length:--text-ui) leading-5 text-dp-text-2">{fleetNeeds()}</span>
            </DropdownMenuItem>
          ) : fleetTypes.length === 0 ? (
            <DropdownMenuItem onSelect={() => linkFleetOfType(groupId)}>
              <ICONS.linkFleet />
              {t.groupMenu.linkFleet}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <ICONS.linkFleet />
                {t.groupMenu.linkFleet}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent aria-label={fleetTypesText.picker.list} data-fleet-types className="w-72">
                {/* Generic first: today's Fleet. Each type's line, when it has one, follows its name. */}
                <DropdownMenuItem data-fleet-type-pick="generic" onSelect={() => linkFleetOfType(groupId)}>
                  <span className="shrink-0">{fleetTypesText.generic.name}</span>
                  <span className="min-w-0 truncate text-(length:--text-ui) text-dp-text-2">{fleetTypesText.generic.description}</span>
                </DropdownMenuItem>
                {fleetTypes.map((type) => (
                  <DropdownMenuItem key={type.id} data-fleet-type-pick={type.id} onSelect={() => linkFleetOfType(groupId, type.id)}>
                    <span className="shrink-0">{type.name}</span>
                    <span className="min-w-0 truncate text-(length:--text-ui) text-dp-text-2">{type.description}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          );
      case "group.speciality":
        return <SpecialityMenu groupId={groupId} speciality={speciality} onDone={() => setOpen(false)} />;
      case "group.pantheon":
        return <NamesMenu current={pantheon} onPick={(id) => setGroupPantheon(groupId, id)} />;
      default:
        return <CommandItem id={key} ctx={ctx} />;
    }
  };
  /** A group of groups takes its own rows only; the submenus are drawn whatever the registry says. */
  const NEST_ROWS = new Set(["group.arrange", "group.rename", "group.pause", "group.resume", "group.ungroup", "group.close"]);
  const visible = (key: string) => {
    if (nest) return NEST_ROWS.has(key);
    if (key === "group.addAgent" || key === "group.arrange" || key === "group.speciality" || key === "group.pantheon") return true;
    return commandVisible(key, ctx);
  };
  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        // Nothing is known of the agents before the first look: the submenu would open empty.
        if (next && !agentsStore.getState().loaded) void agentsStore.getState().load().catch(() => undefined);
        setOpen(next);
      }}
    >
      <DropdownMenuTrigger asChild>
        {trigger ?? (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t.panel.groupMenu}
            // A native title, like the label's fold chevron beside it: no tooltip over the canvas.
            title={t.panel.groupMenu}
            className="pointer-events-auto relative ml-1 size-5 rounded-sm text-dp-text-2 after:absolute after:-inset-0.5 hover:text-dp-text"
          >
            <ChevronDown className="size-3.5" />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-48"
        onCloseAutoFocus={(e) => {
          // On the canvas, focus must not come back to the ⌄: it would close Excalidraw's name editor. The panel's ⋯
          // gets it back, so the keyboard keeps its place, unless a pick handed it on: the name field, a dialog, the notes.
          const elsewhere = document.activeElement !== null && document.activeElement !== document.body;
          if (!trigger || renaming.current || elsewhere) e.preventDefault();
          renaming.current = false;
        }}
      >
        <MenuRows entries={entries} render={render} visible={visible} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
