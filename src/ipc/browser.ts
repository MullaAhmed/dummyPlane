import { call } from "./invoke";

/** The folders of the projects the engine's browser is on in, the whole set: its guard refuses everywhere else. */
export const engineBrowserProjects = (folders: string[]) => call<void>("engine_browser_projects", { folders });
