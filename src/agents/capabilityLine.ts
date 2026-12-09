import type { AgentId } from "@/ipc/pty";
import { can, isTeamAgent, runsFleet } from "./capabilities";

/** What dummyPlane adds around a CLI that a person can be told about, in the order they are read. */
export type Feature = "fleets" | "subAgents" | "usage";

/**
 * The features a CLI has here, read from the capability table so that what a screen says stays true as adapters land:
 * Home's cards, and later Settings' grid. Empty for a CLI that is a terminal on the canvas and no more.
 */
export function featuresOf(agent: AgentId): Feature[] {
  const features: Feature[] = [];
  if (runsFleet(agent)) features.push("fleets");
  if (isTeamAgent(agent)) features.push("subAgents");
  if (can(agent, "usage")) features.push("usage");
  return features;
}
