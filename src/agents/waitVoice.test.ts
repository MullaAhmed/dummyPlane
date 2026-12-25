import { expect, it } from "vitest";
import { awayVoice, voiceOf, type OnScreen, type WaitVoice } from "./waitVoice";

/** Each place an agent can wait in, and the one voice that says it: never none (the Decider's condition, 2026-12-25). */
const TABLE: [where: string, agent: { here: boolean; inSight: boolean }, screen: OnScreen, voice: WaitVoice][] = [
  ["on the canvas, its question whole", { here: true, inSight: true }, { page: "canvas", cornerCovered: false }, "card"],
  ["the same, with a window over the notice's corner", { here: true, inSight: true }, { page: "canvas", cornerCovered: true }, "card"],
  ["on the canvas, out of sight (away, folded, covered, far, scrolled, another tab)", { here: true, inSight: false }, { page: "canvas", cornerCovered: false }, "notice"],
  ["the same, with a window over the notice's corner", { here: true, inSight: false }, { page: "canvas", cornerCovered: true }, "bell"],
  ["the Settings tab", { here: true, inSight: false }, { page: "settings", cornerCovered: false }, "bell"],
  ["the Memory tab", { here: true, inSight: false }, { page: "memory", cornerCovered: false }, "bell"],
  ["the floating Settings page", { here: true, inSight: false }, { page: "canvas", cornerCovered: true }, "bell"],
  ["the Code tab, whose files stand in the notice's corner", { here: true, inSight: false }, { page: "code", cornerCovered: false }, "bell"],
  ["an output's tab", { here: true, inSight: false }, { page: "other", cornerCovered: false }, "notice"],
  ["an output's tab with a window over the corner", { here: true, inSight: false }, { page: "other", cornerCovered: true }, "bell"],
  ["the Chat view", { here: true, inSight: false }, { page: "chat", cornerCovered: false }, "chatBar"],
  ["the Chat view over a card that would be in sight", { here: true, inSight: true }, { page: "chat", cornerCovered: false }, "chatBar"],
  ["another project, or the home screen", { here: false, inSight: false }, { page: "canvas", cornerCovered: false }, "chip"],
  ["another project, from the Settings tab", { here: false, inSight: false }, { page: "settings", cornerCovered: true }, "chip"],
];

it.each(TABLE)("%s: one voice", (_where, agent, screen, voice) => {
  expect(voiceOf(agent, screen)).toBe(voice);
});

it("gives every case a voice, and a card's own only to a question in sight on the canvas", () => {
  for (const page of ["canvas", "chat", "settings", "memory", "code", "other"] as const)
    for (const cornerCovered of [true, false])
      for (const here of [true, false])
        for (const inSight of [true, false]) {
          const voice = voiceOf({ here, inSight }, { page, cornerCovered });
          expect(["card", "notice", "bell", "chatBar", "chip"]).toContain(voice);
          expect(voice === "card").toBe(here && inSight && page === "canvas");
          // What the notice and the bell read is the same answer.
          if (here && voice !== "card") expect(awayVoice({ page, cornerCovered })).toBe(voice);
        }
});
