// Hands T3 Code thread links to dummyPlane, on the person's click only: the toolbar button on a thread's page, or "Open
// in dummyPlane" on a thread link (on any page) or a thread's page. Nothing else: no message, nothing read from a page.
import { handoffOf, threadLinkOf } from "./link.js";

const LINK_MENU = "open-link-in-dummyplane";
const PAGE_MENU = "open-page-in-dummyplane";
const THREADS = ["https://app.t3.codes/threads/*"];

/** Hands `url` over, if it is a thread link; the page stays where it is, the system asks to open dummyPlane. */
function handOver(tabId, url) {
  const link = threadLinkOf(url);
  if (link && tabId !== undefined) chrome.tabs.update(tabId, { url: handoffOf(link) });
}

/** The button is on only where it has a thread to hand over. The url is seen on app.t3.codes alone (its host permission). */
function showButton(tabId, url) {
  if (threadLinkOf(url)) chrome.action.enable(tabId);
  else chrome.action.disable(tabId);
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.action.disable();
  // On a thread link, wherever it is (a chat, a pull request): the link itself is given by the browser, no page is read.
  chrome.contextMenus.create({ id: LINK_MENU, title: "Open in dummyPlane", contexts: ["link"], targetUrlPatterns: THREADS });
  // On a thread's own page.
  chrome.contextMenus.create({ id: PAGE_MENU, title: "Open in dummyPlane", contexts: ["page"], documentUrlPatterns: THREADS });
});

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.url !== undefined || change.status === "complete") showButton(tabId, tab.url);
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  chrome.tabs.get(tabId).then((tab) => showButton(tabId, tab.url), () => {});
});

chrome.action.onClicked.addListener((tab) => handOver(tab.id, tab.url));

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === LINK_MENU) handOver(tab?.id, info.linkUrl);
  else if (info.menuItemId === PAGE_MENU) handOver(tab?.id, info.pageUrl);
});
