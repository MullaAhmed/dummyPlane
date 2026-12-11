import { defineMessages } from "@/i18n";

export const fleetMessages = defineMessages({
  agent: {
    title: "Agent for the Fleet",
    description: "The Fleet runs on this CLI, and so does every agent it starts: its team, the agents that take its queue, and their sub-agents",
    label: "CLI the Fleet runs on",
    installed: "Installed",
    missing: "Not installed",
    /** In a list's row, in a few words: installed, and cannot carry a Fleet. The dialog says why. */
    cannotYet: "Cannot run a Fleet yet",
    /** A CLI that cannot carry a Fleet: its own limit, from the capability table, or "not yet" while its adapter is to come. */
    notYet: "Installed · not supported yet: dummyPlane cannot give it its tools and the mission's permissions",
    /** A CLI whose read-only rail is built but not yet run on it: a Fleet must never write, so it waits for that. */
    unverified: "Installed · its read-only rail is not yet tried on it, so it cannot run a Fleet",
    limit: (why: string) => `Installed · ${why}`,
    missingLimit: (why: string) => `Not installed · ${why}`,
    missingWhy: "Not installed · and not supported for a Fleet yet",
    /** On a Fleet entry that is greyed: no installed CLI can run one. `clis` is "Claude or Codex", from the table. */
    needs: (clis: string) => `Needs a CLI that runs Fleets: ${clis}`,
    pick: "Pick a CLI",
    cancel: "Cancel",
    use: (agent: string) => `Use ${agent}`,
    menu: (agent: string) => `Fleet agent: ${agent}…`,
    notSaved: "Could not save the Fleet's agent",
    /** Chosen on screen, not on disk. */
    forNow: "It applies for now; dummyPlane will not remember it after a restart",
    /** The CLI the Fleet would run on is missing, and another that can carry one is installed. */
    notInstalledTitle: (agent: string) => `${agent} is not installed`,
    notInstalledNext: "The Fleet runs on it. Install it, or choose another CLI in Settings, Fleet agent",
    /** No CLI that can carry a Fleet is installed: nothing to install first and nothing to choose. */
    noneInstalled: "No installed CLI can run a Fleet",
    noneInstalledNext: (clis: string) => `A Fleet runs on ${clis}: install one (see "Getting started" on the home screen), then try again`,
  },
});
