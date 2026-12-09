import { runCommand, type CommandContext } from "@/commands/command";
import type { Point } from "@/agents/terminals";
import { entryOf, isTurn, lineAt, openArc, opensArc, turnPage, viewOf, type ArcFrom } from "./arc";
import { closeRadial, radialStore, updateRadial } from "./radialState";
import { lineOf, type RingSlot } from "./rings";

/** Closes the ring, then runs `definition`'s command, read in `context`, on the next frame (see `chooseSlot`). */
function run(definition: RingSlot, context: CommandContext) {
  closeRadial();
  const line = lineOf(definition, context);
  if (!line?.enabled || !line.command) return;
  const { command, context: ctx } = line;
  requestAnimationFrame(() => runCommand(command, ctx));
}

/**
 * Chooses place `place` of the dial on screen, the ring's or the open level's: closes the ring, then runs its command on
 * the next frame, once the ring has left the screen (Excalidraw pastes only over its canvas), evaluated now: a target gone
 * meanwhile does nothing. A chip with a level (More, Arrange, Other agent) opens it at once instead, and the ring stays; so does
 * one of a level (More's Arrange). A chip whose level holds one entry runs that entry; "More (n)" of a paged level turns its page. An empty place and a greyed chip choose
 * nothing, the ring staying for the hub to say why. A level opened by the pointer chooses nothing until the pointer moves
 * (`OpenArc.under`): the click or the release that opened it, or a second one at once (a double click), never arranges.
 * `at` is where the pointer is: where the level opened finds its places under it.
 */
export function chooseSlot(place: number, options: { keyboard?: boolean; at?: Point } = {}) {
  const { ring } = radialStore.getState();
  if (!ring) return;
  const arc = ring.arc ?? null;
  const view = viewOf(ring);
  const line = lineAt(view, place);
  if (!line) return;
  if (arc?.under || !line.enabled) {
    if (ring.pressed || ring.sliding) updateRadial({ pressed: false, sliding: false });
    return;
  }
  if (arc && isTurn(view, place)) {
    updateRadial({ pressed: false, sliding: false });
    turnPage({ keyboard: options.keyboard });
    return;
  }
  const from: ArcFrom = arc ? { item: place } : { slot: place };
  if (opensArc(from)) {
    updateRadial({ pressed: false, sliding: false, ...(arc ? {} : { hovered: place }) });
    // A chip that waits on its first look may find no choice to make: a click or Enter then runs the one entry.
    openArc({ from, keyboard: options.keyboard, at: options.at, chooseAfterLook: () => chooseSlot(place, options) });
    return;
  }
  const owner = entryOf(ring, from);
  if (owner) run(owner.slot, owner.context);
}
