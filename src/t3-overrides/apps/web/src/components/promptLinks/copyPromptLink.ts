// dummyPlane override of apps/web/src/components/promptLinks/copyPromptLink.ts: a prompt link opens a prompt on upstream's own
// site (app.t3.codes/new?prompt=...), so there is none here. With no link, the page draws no "Copy prompt link": not under a
// message, nor in the command palette. A message's own Copy gives its text, as before.
export { copyPromptLink, promptLinkRepositoryOf } from "t3-upstream:apps/web/src/components/promptLinks/copyPromptLink.ts";

export const promptLinkFor = (..._prompt: unknown[]): string | null => null;
export const composerPromptLink = (_input: unknown): string | null => null;
