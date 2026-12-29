import { createStore } from "zustand";
import { leaveSettings } from "@/settings/settingsStore";
import { openChatView } from "../chatViewStore";

/*
 * What dummyPlane's Settings asks the Chat view's page to show over the chat, held until the page stands ready to hear it
 * (`./bridge.ts`): the page's editor of what a chat's row shows, and the licences of the packages the page is built with.
 */

export type PageAsk = "sidebarRows" | "licences";

export const pageAsksStore = createStore<{ asked: PageAsk | null }>()(() => ({ asked: null }));

/** Leaves Settings for the Chat view, which shows what was asked. */
export function askPage(asked: PageAsk) {
  pageAsksStore.setState({ asked });
  leaveSettings();
  openChatView();
}

/** Once, by what sends it to the page. */
export function takePageAsks(): PageAsk[] {
  const { asked } = pageAsksStore.getState();
  if (!asked) return [];
  pageAsksStore.setState({ asked: null });
  return [asked];
}
