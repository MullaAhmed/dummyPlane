import type { EngineInfo } from "./engine";
import { call } from "./invoke";

/** The running engine's address and token; null when none runs. It starts none. */
export const engineRunning = () => call<EngineInfo | null>("engine_running");

/** Whether the engine is on this PC, or anything it downloaded. It starts nothing. */
export const engineOnThisPc = () => call<boolean>("engine_on_this_pc");

/** Stops the engine, then removes its programs and its browser, never the chats. Answers the folders that stayed. */
export const engineRemoveDownloads = () => call<string[]>("engine_remove_downloads");
