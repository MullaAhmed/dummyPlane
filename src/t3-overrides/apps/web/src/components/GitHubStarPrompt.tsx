// dummyPlane override of apps/web/src/components/GitHubStarPrompt.tsx: after a few messages upstream asks for a star on its own
// repository, and gives it with the person's GitHub login. Never asked here.
export const startGitHubStarPromptSync = (): (() => void) => () => undefined;
export const recordPromptSent = async (_environmentId: unknown): Promise<void> => undefined;
