// dummyPlane override of apps/web/src/components/settings/pairingUrls.ts: no pairing link goes through upstream's hosted app
// (it would hand it the host and the token). Its callers then give the link to the server itself.
export { resolveDesktopPairingUrl } from "t3-upstream:apps/web/src/components/settings/pairingUrls.ts";

export const resolveHostedPairingUrl = (_endpointUrl: string, _credential: string): string | null => null;
