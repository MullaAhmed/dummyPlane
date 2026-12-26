/**
 * Where hints and dialogs open: the page's body, but in the Chat view's page, whose styles are not ours, where an output's stand in
 * an element of their own (`@/outputPage/page`). Undefined: the body.
 */
let host: HTMLElement | undefined;
export const portalHost = () => host;
export const setPortalHost = (element: HTMLElement) => void (host = element);
