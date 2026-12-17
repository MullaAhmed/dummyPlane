import { createStore } from "zustand";
import type { NotificationFilter } from "./view";

/** The bell's panel: open or not, and the filter it opens on. A toast that counts several changes opens it on them. */
export const notificationPanelStore = createStore<{ open: boolean; filter: NotificationFilter }>()(() => ({ open: false, filter: "all" }));

export const setNotificationsOpen = (open: boolean) => notificationPanelStore.setState(open ? { open, filter: "all" } : { open });

/** Opens the bell's panel on one kind of news. */
export const openNotifications = (filter: NotificationFilter) => notificationPanelStore.setState({ open: true, filter });
