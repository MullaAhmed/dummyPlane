// dummyPlane override of apps/web/src/branding.ts (t3/manifest.json "overrides"): the client is dummyPlane's Chat view,
// so it says dummyPlane's name and links to no upstream site (TRADEMARK.md). The rest is upstream's own logic.
import { formatAppDisplayName, resolveHostedAppChannelLabel } from "./branding.logic";

export const HOSTED_APP_CHANNEL: "latest" | "nightly" | null = null;
export const HOSTED_APP_CHANNEL_LABEL = resolveHostedAppChannelLabel(HOSTED_APP_CHANNEL);
export const APP_BASE_NAME = "dummyPlane";
// A release, as the client reads one: no channel in the name (dummyPlane is not upstream's beta).
export const APP_STAGE_LABEL = "Latest";
export const APP_DISPLAY_NAME = formatAppDisplayName({ baseName: APP_BASE_NAME, stageLabel: APP_STAGE_LABEL });
export const APP_VERSION = import.meta.env.APP_VERSION || "0.0.0";
// Nothing to download or install from here: dummyPlane is the app.
export const DESKTOP_DOWNLOAD_URL = "";
export const MOBILE_APP_URL = "";
