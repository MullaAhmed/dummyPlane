/*
 * The example loops of the open project, some running.
 */
import { loopsStore } from "@/loops/live";
import { LOOPS_VERSION, type LoopDef } from "@/loops/model";
import { LOOPS_KEY } from "@/loops/store";
import { settings } from "../mocks/ipc";
import { PROJECT_ID } from "./names";

export const exampleLoops = (): LoopDef[] => [
  { id: "l1", projectId: PROJECT_ID, name: "Run the tests", instruction: "Run the tests and fix what fails.", targets: ["t-hulk"], trigger: { kind: "interval", minutes: 30 }, maxRuns: 10 },
  { id: "l2", projectId: PROJECT_ID, name: "Pick the next ticket", instruction: "Take the next item of BACKLOG.md.", targets: ["t-thor", "t-storm"], trigger: { kind: "idle" }, maxMinutes: 120 },
  { id: "l3", projectId: PROJECT_ID, name: "Fix lint", instruction: "Fix the lint errors.", targets: ["t-storm"], trigger: { kind: "output", text: "error" }, maxRuns: 3 },
];

/** The store read, the loops of `running` on; `stopped` ones say why they stopped. */
export function seedLoops(loops: LoopDef[], running: string[] = [], stopped: Record<string, "runs" | "duration" | "manual"> = {}) {
  const saved = { version: LOOPS_VERSION, loops };
  settings.set(LOOPS_KEY, saved);
  loopsStore.setState({
    loops,
    loaded: true,
    runtime: Object.fromEntries([
      ...running.map((id, i) => [id, { running: true, runs: 2 + i, startedAt: Date.now() - 18 * 60_000, stoppedBecause: null }]),
      ...Object.entries(stopped).map(([id, why]) => [id, { running: false, runs: 3, startedAt: null, stoppedBecause: why }]),
    ]),
  });
}
