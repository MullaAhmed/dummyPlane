/**
 * `crypto.randomUUID` for a page that has none. Browsers give it to pages of a secure address alone: not to one opened over
 * plain HTTP by a private address, as web access on the Wi-Fi is, where whatever makes an id would throw. A browser's page
 * imports this before anything else; `getRandomValues`, which every page has, makes the same kind of id (version 4).
 */
export function giveRandomUuid(to: Pick<Crypto, "getRandomValues"> & { randomUUID?: Crypto["randomUUID"] }) {
  if (typeof to.randomUUID === "function") return;
  to.randomUUID = () => {
    const bytes = to.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6]! & 0x0f) | 0x40;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
}

giveRandomUuid(crypto);
