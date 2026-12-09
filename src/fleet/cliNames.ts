import { AGENTS } from "@/agents/catalog";
import { FLEET_CAPABLE } from "./capable";

/** The CLIs a Fleet can run on, as a person reads them: "Claude or Codex". It grows by itself as adapters land. */
export function fleetCliNames(): string {
  const names = FLEET_CAPABLE.map((id) => AGENTS[id].label);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}` : (names[0] ?? "");
}
