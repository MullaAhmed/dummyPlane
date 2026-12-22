import { call } from "./invoke";

/**
 * Links from outside the app (`src-tauri/src/links.rs`): `dummyplane://…` given to dummyPlane by Windows, at its start
 * or to the running instance. Rust only keeps those that start with `dummyplane:`; the page reads them strictly
 * (`@/links/t3Link`).
 */

/** The links handed over since the last take, oldest first. */
export const linksTake = () => call<string[]>("links_take");

/** The event Rust sends when a link was handed over: take it with `linksTake`. */
export const LINKS_EVENT = "dummyplane-links";

/** The environment id of the person's own T3 Code on this PC (its `userdata/environment-id`, nothing else read); null when none. */
export const t3HomeEnvironmentId = () => call<string | null>("t3_home_environment_id");

/** Whether Windows opens `dummyplane://` links with an app, and whether with this one. */
export interface LinkScheme {
  registered: boolean;
  ours: boolean;
}

export const linkSchemeState = () => call<LinkScheme>("link_scheme_state");
/** Windows opens `dummyplane://` links with this app from now on (for this Windows user only). */
export const linkSchemeRegister = () => call<void>("link_scheme_register");
/** Windows forgets `dummyplane://`, if it is this app's. */
export const linkSchemeUnregister = () => call<void>("link_scheme_unregister");

/** The read-only connection to the person's own T3 Code (`src-tauri/src/t3_home.rs`): its token never reaches the page. */
export interface HomeConnection {
  connected: boolean;
  port: number | null;
}

/** Spends the pairing code (or pairing link) the person pasted for a read-only session; refused for anything wider. */
export const t3HomeConnect = (pasted: string) => call<HomeConnection>("t3_home_connect", { pasted });
export const t3HomeState = () => call<HomeConnection>("t3_home_state");
/** Forgets the connection here: T3 Code still lists it until the person revokes it there. */
export const t3HomeDisconnect = () => call<void>("t3_home_disconnect");
/** A one-time WebSocket ticket to read with, once the server is checked again. */
export const t3HomeTicket = () => call<{ port: number; ticket: string }>("t3_home_ticket");
