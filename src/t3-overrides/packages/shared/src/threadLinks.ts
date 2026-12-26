// dummyPlane override of packages/shared/src/threadLinks.ts: the client writes thread links in dummyPlane's own form
// (t3/links.mjs), and still reads the ones of upstream's hosted app that older messages hold: each shows as the thread's chip,
// whose copy is dummyPlane's link.
import { parseThreadLinkHref as upstream } from "t3-upstream:packages/shared/src/threadLinks.ts";

export * from "t3-upstream:packages/shared/src/threadLinks.ts";

export const parseThreadLinkHref: typeof upstream = (href, appOrigins) =>
  upstream(href.replace(/^https:\/\/app\.t3\.codes\/threads\//, "dummyplane://open/threads/"), appOrigins);
