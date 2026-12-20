/**
 * What a person does to a chat besides talking to it: its queue, its model. Each sends one command to the engine, and is
 * false when it did not reach it or was refused, the reason said in the chat; the engine's own news then shows the change.
 */

/** Changes the words of a message that waits its turn. */
export function editQueued(_nodeId: string, _runId: string, _text: string): Promise<boolean> {
  throw new Error("editQueued is not written yet");
}

/** Takes a message out of the queue. */
export function removeQueued(_nodeId: string, _runId: string): Promise<boolean> {
  throw new Error("removeQueued is not written yet");
}

/** Puts a waiting message before another one, or last (null). */
export function moveQueued(_nodeId: string, _runId: string, _before: string | null): Promise<boolean> {
  throw new Error("moveQueued is not written yet");
}

/** Hands a waiting message to the agent now, in the work under way. False when nothing works: it starts by itself. */
export function steerWithQueued(_nodeId: string, _runId: string): Promise<boolean> {
  throw new Error("steerWithQueued is not written yet");
}

/** Lets a held queue go on. */
export function resumeQueue(_nodeId: string): Promise<boolean> {
  throw new Error("resumeQueue is not written yet");
}

/** The model of the chat's next turns: on the node at once, and in the engine once it has the thread. */
export function setChatModel(_nodeId: string, _model: string): Promise<boolean> {
  throw new Error("setChatModel is not written yet");
}
