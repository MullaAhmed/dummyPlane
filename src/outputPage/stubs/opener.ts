/** `@tauri-apps/plugin-opener` in the Chat view's page: the app opens the link, once it has checked it again. */
import { openIn } from "../doors";
export const openUrl = async (url: string) => void openIn(url);
