/** The engine's own id: the chat page names a chat by it and the thread's. */
export async function engineId(): Promise<string> {
  const answer = await fetch("/.well-known/t3/environment");
  const { environmentId } = (await answer.json()) as { environmentId?: unknown };
  if (typeof environmentId !== "string") throw new Error("The engine did not say its id");
  return environmentId;
}
