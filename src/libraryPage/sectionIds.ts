/*
 * The Library page's sections, apart from their registry (`sections.tsx`): the store that opens one is reached by what
 * agents run, and the registry loads screens they must never reach (`library/reach.test.ts`).
 */
export type LibrarySectionId = "presets" | "fleets" | "skills" | "plugins" | "shared";
