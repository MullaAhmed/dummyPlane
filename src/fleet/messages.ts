import { defineMessages } from "@/i18n";

export const fleetMessages = defineMessages({
  agent: {
    missing: "Not installed",
    /** In a list's row, in a few words: installed, and cannot carry a Fleet. The dialog says why. */
    cannotYet: "Cannot run a Fleet yet",
    /** On a Fleet entry that is greyed: no installed CLI can run one. `clis` is "Claude or Codex", from the table. */
    needs: (clis: string) => `Needs a CLI that runs Fleets: ${clis}`,
    menu: (agent: string) => `Fleet agent: ${agent}…`,
    notSaved: "Could not save the Fleet's agent",
    /** Chosen on screen, not on disk. */
    forNow: "It applies until dummyPlane restarts",
    /** The CLI the Fleet would run on is missing, and another that can carry one is installed. */
    notInstalledTitle: (agent: string) => `${agent} is not installed`,
    notInstalledNext: "Install it, or pick another in Settings › Agents › Advanced",
    /** No CLI that can carry a Fleet is installed: nothing to install first and nothing to choose. */
    noneInstalled: "No installed CLI can run a Fleet",
    noneInstalledNext: (clis: string) => `Install ${clis} from the home screen`,
  },
});
