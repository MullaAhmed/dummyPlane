import { can } from "@/agents/capabilities";
import { MANAGER_ROLE } from "@/ipc/pty";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";

/**
 * What a typed fleet adds to a session's launch (`startSession`), read from the nodes alone: the scratch folder its
 * mission grants (`--add-dir`) and the block its Fleet and Manager read after their role. Kept apart from
 * `./fleetType`, which loads the fleet types, the presets and the mission's stores: every terminal's launch reads this,
 * and only a typed fleet's loads the block's builder. A Generic fleet adds nothing, and waits for nothing.
 */

/** Whether the fleet `fleetId` names a fleet type: only then is anything read, and a Generic path waits for nothing more than before. */
export function typedFleet(fleetId: string): boolean {
  const record = nodesStore.getState().nodes[fleetId];
  return record?.kind === "fleet" && Boolean(record.payload.fleetTypeId);
}

/** The scratch folder a typed mission grants its sessions, from its go-ahead until it is cleaned up. */
export function missionScratch(fleetId: string): string | undefined {
  const record = nodesStore.getState().nodes[fleetId];
  const mission = record?.kind === "fleet" ? record.payload.mission : undefined;
  return mission && mission.state !== "redaction" && mission.state !== "plan" ? mission.folders?.scratch : undefined;
}

/**
 * The folders a session may read and write beyond its own (`--add-dir`), for a CLI that takes them (`addDirs`: Claude
 * and Codex): its terminal's grants (`addDirs`: a Manager's, a team agent's and their sub-agents', given when they were
 * made), and a Fleet its own mission's scratch folder. A Fleet before its go-ahead has none. Each once, whatever its case.
 */
export function grantedFolders(nodeId: string, payload: Pick<TerminalPayload, "agent" | "addDirs">): string[] {
  if (!can(payload.agent, "addDirs")) return [];
  const own = nodesStore.getState().nodes[nodeId]?.kind === "fleet" ? missionScratch(nodeId) : undefined;
  const all = [...(payload.addDirs ?? []), ...(own ? [own] : [])];
  const key = (dir: string) => dir.trim().toLowerCase();
  return all.filter((dir, i) => all.findIndex((other) => key(other) === key(dir)) === i);
}

/**
 * The block a session reads after its role (`ClaudeLaunch.fleetType`, `CodexLaunch.fleetType`): a typed fleet's own,
 * and its mission's Manager's (`payload.fleet`), built by `./fleetType`, loaded then. Undefined, read without a wait,
 * for every other session and a Generic fleet; a failed build is no block, never a launch refused.
 */
export function typeBlockFor(nodeId: string, payload: Pick<TerminalPayload, "agent" | "role" | "fleet">): Promise<string | undefined> | undefined {
  const own = nodesStore.getState().nodes[nodeId]?.kind === "fleet";
  const fleetId = own ? nodeId : payload.role === MANAGER_ROLE ? payload.fleet : undefined;
  if (!fleetId || !typedFleet(fleetId)) return undefined;
  return import("./fleetType").then(({ fleetTypeBlock }) => fleetTypeBlock(fleetId, own ? "fleet" : "manager", payload.agent)).catch(() => undefined);
}
