import { getSetting, keepSettingAside, setSetting } from "@/ipc/db";
import { readProjectFleetTypes } from "./read";
import { fleetTypesKey, type ProjectFleetTypes } from "./types";

/**
 * A project's fleet types as saved. What the read left out is kept aside first (`keepSettingAside`), as the agent
 * presets' is: the next save would lose it otherwise.
 */
export async function readSavedFleetTypes(projectId: string): Promise<ProjectFleetTypes> {
  const raw = await getSetting<unknown>(fleetTypesKey(projectId));
  const { value, leftOut } = readProjectFleetTypes(raw);
  if (leftOut !== "none") await keepSettingAside(fleetTypesKey(projectId), leftOut === "some");
  return value;
}

export const saveFleetTypes = (projectId: string, value: ProjectFleetTypes): Promise<void> => setSetting(fleetTypesKey(projectId), value);
