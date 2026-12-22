import { call } from "./invoke";

/** The Chat view's client, as the app's proxy serves it (src-tauri/src/chat_client). */
export interface ChatClientInfo {
  /** False when no client was built: the app keeps its own Chat view. */
  available: boolean;
  /** The page to frame, with this run's secret. */
  url: string;
}

/** Starts the proxy (the engine must run), or answers the one that runs. */
export const chatClientOpen = () => call<ChatClientInfo>("chat_client_open");

/** Whether a built client is there, without starting anything. */
export const chatClientAvailable = () => call<boolean>("chat_client_available");
