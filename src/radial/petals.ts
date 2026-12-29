import { ICONS } from "@/commands/icons";
import { arrangeLayoutStore } from "@/app/arrangeLayoutSetting";
import type { Command, CommandContext } from "@/commands/command";
import { agentsStore, isAvailable } from "@/agents/agentsStore";
import { arrangeAs, type ArrangeTarget } from "@/agents/arrangeAs";
import { ARRANGE_LAYOUTS, type ArrangeLayout } from "@/agents/arrangeLayout";
import { layoutShown } from "@/agents/groupLayoutNow";
import { AGENTS, AGENTS_WITHOUT_OPTIONS, defaultAgent, DELETES_NOT_BLOCKED, launchOrder } from "@/agents/catalog";
import { noteLaunched } from "@/agents/defaultAgent";
import { addAgentToGroup } from "@/agents/groups";
import { agentsMessages } from "@/agents/messages";
import { addFleetToGroup } from "@/fleet/fleets";
import { fleetTypeChoicesNow } from "@/fleetTypes/choice";
import { fleetTypesMessages } from "@/fleetTypes/messages";
import { toastError } from "@/lib/errorToast";
import { placeFleet } from "@/agents/quickActions";
import { launchOtherAgent, noAgentFound, otherAgentsOf } from "@/agents/otherAgents";
import type { AgentId } from "@/ipc/pty";
import type { Point } from "@/agents/terminals";
import { messages } from "@/i18n";
import { shellMessages } from "@/shell/messages";
import { radialMessages } from "./messages";
import type { RingSlot } from "./rings";

/*
 * The wedges of the arcs that are not More's (the petals): Arrange's layouts and Other agent's agents. They run
 * commands of their own, not the registry's: the palette offers the same choices in its lists (src/agents/
 * ArrangeLayoutMenu.tsx, OtherAgentMenu.tsx), which open the same routines (arrangeAs, launchOtherAgent).
 */

/** A petal's own command, for its name and its run: it is in no palette. */
function petal(id: string, label: string, run: (ctx: CommandContext) => void, disabled?: () => string): Command {
  return { id, label, section: "", keywords: [], available: () => true, disabled, run };
}

/** A layout's picture: the shape it lays the canvas out in. */
const LAYOUT_ICONS: Record<ArrangeLayout, RingSlot["icon"]> = {
  grid: ICONS.layoutGrid,
  row: ICONS.layoutRow,
  column: ICONS.layoutColumn,
  "columns-2": ICONS.layoutColumns2,
  "columns-3": ICONS.layoutColumns3,
  "columns-4": ICONS.layoutColumns4,
  tree: ICONS.layoutTree,
};

/**
 * The arc of an Arrange wedge: the seven layouts of Settings → Arrange layout, in its order, the one its target stands
 * in marked (src/agents/groupLayoutNow.ts): for the canvas or a selection the saved one, for a group its own (the
 * layout its Arrange gave it, or the tree for a family, who opened whom), none for a group that keeps none; the hub says
 * which, and names the saved one when the group's differs. A pick arranges `targetOf` its context in that layout
 * (src/agents/arrangeAs.ts), as the palette's Choose a layout does: picked for the whole canvas, the layout is the setting
 * too; for a group or a selection, it is used once.
 */
export function arrangePetals(targetOf: (ctx: CommandContext) => ArrangeTarget | null): (ctx: CommandContext) => RingSlot[] {
  return () => {
    const names = messages(shellMessages).settings.arrangeLayouts;
    const shown = (ctx: CommandContext) => {
      const saved = arrangeLayoutStore.getState().layout;
      const target = targetOf(ctx);
      return { saved, ...(ctx.workspaceId && target ? layoutShown(ctx.workspaceId, target, saved) : { layout: saved, whose: "saved" as const }) };
    };
    const note = (ctx: CommandContext, layout: ArrangeLayout) => {
      const t = messages(radialMessages);
      const { saved, layout: now, whose } = shown(ctx);
      if (now === layout) return whose === "flowchart" ? t.groupFamily : whose === "group" ? t.groupLayout : t.savedLayout;
      // A group in another layout, or in none: the saved one is the canvas's, not the group's.
      return layout === saved ? t.canvasLayout : null;
    };
    return ARRANGE_LAYOUTS.map(
      (layout): RingSlot => ({
        command: petal(`radial.arrange.${layout}`, names[layout], (ctx) => {
          const target = targetOf(ctx);
          if (ctx.workspaceId && target) arrangeAs(ctx.workspaceId, target, layout);
        }),
        short: () => names[layout],
        icon: LAYOUT_ICONS[layout],
        marked: (ctx) => shown(ctx).layout === layout,
        note: (ctx) => note(ctx, layout),
      }),
    );
  };
}

/** Where an Other agent's arc starts: wait for the first look at this machine's agents, and look again (an install since shows up). */
export function lookForAgents(): { ready: boolean; done: Promise<unknown> } {
  const ready = agentsStore.getState().loaded;
  return { ready, done: agentsStore.getState().load().catch(() => undefined) };
}

/** Whether the first look at this machine's agents is still to come: the arc of Other agent lists nothing final until then. */
export const waitingForAgents = (): boolean => !agentsStore.getState().loaded;

/**
 * The arc of the canvas ring's Other agent: the agents its list offers (src/agents/otherAgents.ts), in the same order,
 * the default agent marked, each started at the ring's press point by the list's own routine. Where no agent of a
 * program was found, a greyed wedge says so first, with where to install one; it stands alone when the look found
 * nothing at all.
 */
export function agentPetals(): RingSlot[] {
  const { agents } = agentsStore.getState();
  const listed = otherAgentsOf(agents ?? []);
  const fallback = defaultAgent(agents ?? []);
  const text = messages(agentsMessages);
  const petals = listed.map(
    (id): RingSlot => ({
      command: petal(`radial.other.${id}`, AGENTS[id].label, (ctx) => launchOtherAgent(id, ctx.at)),
      // As on the ring's launches: the first word of its name ("Qwen Code" → "Qwen").
      short: () => AGENTS[id].label.split(" ")[0],
      icon: AGENTS[id].Icon,
      marked: () => id === fallback,
      note: () => (DELETES_NOT_BLOCKED.has(id) ? text.agentMenu.deletesNotBlocked : id === fallback ? messages(radialMessages).defaultAgent : null),
    }),
  );
  if (!noAgentFound(listed)) return petals;
  const none: RingSlot = {
    command: petal("radial.other.none", text.otherAgentMenu.empty, () => undefined, () => text.otherAgentMenu.emptyHint),
    short: "noAgent",
    icon: ICONS.noAgent,
  };
  return [none, ...petals];
}

/**
 * Adds `agent` to the group of the ring, in its free cell nearest `at`, where the ring was opened: the list's own routine
 * (src/agents/GroupAgentMenu.tsx), the default agent noted as it notes it.
 */
function addToGroup(groupId: string | null | undefined, agent: AgentId, at?: Point) {
  if (!groupId) return;
  const text = messages(agentsMessages);
  noteLaunched(agent);
  void addAgentToGroup(groupId, agent, at).catch((error: unknown) => toastError(text.launchFailed, { error, next: text.launchNext }));
}

/**
 * The level of the group ring's Add agent: the agents the group menu's list offers (the agents found, the Shell with them,
 * in its order, the default agent marked), each started in the group by the list's own routine. As Other agent's, a greyed
 * entry first says when no agent of a program was found. The palette's "Add an agent" keeps its list.
 */
export function groupAgentPetals(): RingSlot[] {
  const { agents } = agentsStore.getState();
  const listed = launchOrder(agents ?? [], AGENTS_WITHOUT_OPTIONS).filter((id) => isAvailable(agents ?? [], id));
  const fallback = defaultAgent(agents ?? []);
  const text = messages(agentsMessages);
  const petals = listed.map(
    (id): RingSlot => ({
      command: petal(`radial.addAgent.${id}`, AGENTS[id].label, (ctx) => addToGroup(ctx.groupId, id, ctx.at)),
      short: () => AGENTS[id].label.split(" ")[0],
      icon: AGENTS[id].Icon,
      marked: () => id === fallback,
      note: () => (DELETES_NOT_BLOCKED.has(id) ? text.agentMenu.deletesNotBlocked : id === fallback ? messages(radialMessages).defaultAgent : null),
    }),
  );
  if (!noAgentFound(listed)) return petals;
  const none: RingSlot = {
    command: petal("radial.addAgent.none", text.otherAgentMenu.empty, () => undefined, () => text.otherAgentMenu.emptyHint),
    short: "noAgent",
    icon: ICONS.noAgent,
  };
  return [none, ...petals];
}

/**
 * The level of a Fleet chip (the canvas ring's Fleet, the group ring's Link fleet): Generic, then the repo's fleet types in
 * its order, the picks of the ＋ menu and the palette. `start` runs the pick in the ring's context; none for Generic. With
 * no type, the level holds Generic alone and the chip starts it at once (the one-entry rule).
 */
export function fleetTypePetals(id: string, start: (ctx: CommandContext, fleetTypeId?: string) => void): () => RingSlot[] {
  return () => {
    const text = messages(fleetTypesMessages);
    const generic: RingSlot = {
      command: petal(`radial.${id}.generic`, text.generic.name, (ctx) => start(ctx)),
      short: () => text.generic.name,
      icon: ICONS.fleet,
      note: () => text.generic.description,
    };
    const types = fleetTypeChoicesNow().map(
      (type): RingSlot => ({
        command: petal(`radial.${id}.${type.id}`, type.name, (ctx) => start(ctx, type.id)),
        short: () => type.name,
        icon: ICONS.fleet,
        note: () => type.description || text.picker.summary(type.roles.length, type.phases.length),
      }),
    );
    return [generic, ...types];
  };
}

/** The canvas ring's Fleet starts one at the ring's press point; the group ring's Link fleet links a new one to the group. */
export const fleetPetals = fleetTypePetals("fleet", (ctx, type) => placeFleet(ctx.at, type));
export const linkFleetPetals = fleetTypePetals("linkFleet", (ctx, type) => {
  if (ctx.groupId) void addFleetToGroup(ctx.groupId, type);
});
