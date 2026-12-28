import { useRef, useState } from "react";
import { Check, ChevronRight, DoorClosed } from "lucide-react";
import { Input } from "@/components/ui/input";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { useAnswerHold } from "@/lib/useAnswerHold";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { cn } from "@/lib/utils";
import { AccentButton, Hint } from "@/shell/buttons";
import type { FlowPhase } from "./flow";
import { useKeepFocus } from "./focusHome";
import { missionMessages } from "./messages";
import type { Mission } from "./mission";
import { gateForUser, passGateByUser, phasesLeft, phaseStateList, type PhaseState } from "./phases";

/**
 * A typed mission's phases (docs/fleet.md, "Phases"), as the `mission` tool gives them (`phaseStateList`): one line,
 * each phase with where it stands, the current one in the text's ink, one waiting at its gate in the wait tone with a
 * closed door. Before the go-ahead, the plan's phases, the first opening with it and its gate answered by it. Nothing on
 * a mission without phases.
 */
export function PhaseStrip({ mission }: { mission: Mission }) {
  const t = useMessages(missionMessages).phases;
  const flow = mission.flow;
  if (!flow || flow.phases.length === 0) return null;
  // While the team forms (`lancement`) nothing is open yet: the go-ahead opens the first phase as the mission starts.
  const list = mission.state === "lancement" ? undefined : phaseStateList(mission);
  const before = list === undefined;
  const rows: { phase: FlowPhase; state: PhaseState | "first" }[] = list ?? flow.phases.map((phase, i) => ({ phase, state: i === 0 ? "first" : "later" }));
  // The current phase: the last one opened (before the go-ahead, the first, which the go-ahead opens).
  const current = before ? 0 : rows.reduce((at, row, i) => (row.state === "later" || row.state === "gate" ? at : i), -1);
  const left = phasesLeft(mission);
  // Under approval by phase, the next phase's gate is the Fleet's to ask; under a whole plan the foot asks it (`GatePrompt`).
  const fleetGate = flow.approval === "phase" && left?.why === "gate" ? left : null;
  const firstGate = before ? flow.phases[0].gate : "";
  return (
    <div data-phases className="flex flex-col gap-0.5">
      <div className="flex items-start gap-2">
        <span aria-hidden className="shrink-0 leading-5">
          {t.label}
        </span>
        <ol aria-label={t.label} className="flex min-w-0 flex-wrap items-center gap-x-1 leading-5">
          {rows.map(({ phase, state }, i) => {
            const word = state === "first" ? t.opensAtGoAhead : t.state[state];
            // The current one and one at its gate say their state in words; the others by their ink and mark.
            const said = i === current || state === "gate";
            return (
              <li
                key={phase.title}
                data-phase={phase.title}
                data-state={state}
                aria-current={i === current ? "step" : undefined}
                className={cn("flex min-w-0 items-center gap-1", state === "gate" ? "text-dp-wait" : i === current ? "font-medium text-dp-text" : "text-dp-text-3")}
              >
                {i > 0 && <ChevronRight aria-hidden className="size-3 shrink-0 font-normal text-dp-text-3" />}
                {state === "settled" && <Check aria-hidden className="size-3.5 shrink-0" />}
                {state === "gate" && <DoorClosed aria-hidden className="size-3.5 shrink-0" />}
                <span className="truncate">{phase.title}</span>
                {said ? <span className="shrink-0 font-normal text-dp-text-3">{word}</span> : <span className="sr-only">{word}</span>}
              </li>
            );
          })}
        </ol>
      </div>
      {firstGate && <p className="text-dp-text-3">{t.goAheadAnswers(firstGate)}</p>}
      {fleetGate?.gate && (
        <p className="text-dp-text-3">
          {t.gate(fleetGate.gate)} · {t.gateByFleet}
        </p>
      )}
    </div>
  );
}

/**
 * A whole plan's phase at its gate (`gateForUser`), in the panel's foot where the go-ahead and Land are asked: the gate's
 * question, an answer the Fleet and the Manager read (optional: the click itself says go), and Open. The user's own
 * click (`passGateByUser`), the same path the Manager's pass_gate takes. Its one home: no toast asks it, and the Fleet
 * points the user here when the Manager asks it with need_user.
 */
export function GatePrompt({ nodeId, mission }: { nodeId: string; mission: Mission }) {
  const phase = gateForUser(mission);
  // Mounted only while a gate waits, so its keys' guard has its element from the start; a new gate starts blank.
  return phase ? <GateForm key={phase.title} nodeId={nodeId} phase={phase} /> : null;
}

function GateForm({ nodeId, phase }: { nodeId: string; phase: FlowPhase }) {
  const t = useMessages(missionMessages).gate;
  const [answer, setAnswer] = useState("");
  const block = useRef<HTMLDivElement>(null);
  // No key typed in the answer reaches the canvas: Backspace would delete the node.
  useNativeKeyDown(block, () => undefined);
  const hold = useAnswerHold(phase.title);
  // Open takes the prompt away with the field and the button: the keyboard goes home in the panel (`focusHome`).
  const keepFocus = useKeepFocus();
  const open = () =>
    keepFocus(() => {
      const result = passGateByUser(nodeId, phase.title, answer);
      if ("refused" in result) toastError(t.failed, { error: result.refused });
    });
  return (
    <div ref={block} data-mission-gate role="group" aria-label={t.title(phase.title)} className="flex shrink-0 flex-col gap-1.5 border-t border-dp-line px-3 py-2">
      {/* A question's title, as the panel's others (`READING`, MissionPanel): the UI step, medium. */}
      <p className="text-(length:--text-ui) font-medium text-dp-text">{t.title(phase.title)}</p>
      <p>{phase.gate}</p>
      <form
        ref={hold}
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          open();
        }}
      >
        <Input
          aria-label={t.answer}
          placeholder={t.answerPlaceholder}
          value={answer}
          onChange={(event) => setAnswer(event.target.value)}
          className="h-7 min-w-0 flex-1 px-2 text-xs md:text-xs"
        />
        <Hint label={t.openHint}>
          <AccentButton type="submit" size="sm" className="shrink-0">
            {t.open(phase.title)}
          </AccentButton>
        </Hint>
      </form>
    </div>
  );
}
