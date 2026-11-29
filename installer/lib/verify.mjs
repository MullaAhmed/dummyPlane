// Checks a download against dummyPlane's update key: minisign, as Tauri's signer writes it.
//
// latest.json carries, per file, `signature`: base64 of a minisign .sig file:
//   untrusted comment: <text>
//   <base64: 2-byte algorithm "ED" or "Ed", 8-byte key id, 64-byte Ed25519 signature>
//   trusted comment: <text>
//   <base64: 64-byte Ed25519 signature over (the signature bytes + the trusted comment)>
// "ED" signs the BLAKE2b-512 hash of the file, "Ed" signs the file itself.
import { createHash, createPublicKey, verify } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";

/** `plugins.updater.pubkey` of src-tauri/tauri.conf.json: base64 of a minisign .pub file. */
export const PUBLIC_KEY =
  "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEIzQjUyRjUwMTg5NDVFODYKUldTR1hwUVlVQysxc3g0ZmdtdzZYdTIvQVM5VE01YlJjcXVxdzNYVWhnZ0FHSVd4OGMrM2NLcVkK";

export class VerifyError extends Error {}

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

const text = (b64) => Buffer.from(b64, "base64").toString("utf8").split(/\r?\n/);
const bytes = (b64, length, what) => {
  const b = Buffer.from(b64 ?? "", "base64");
  if (b.length !== length) throw new VerifyError(`The ${what} is malformed.`);
  return b;
};

/** A minisign public key file, as the base64 Tauri's config holds it. */
export function parsePublicKey(b64) {
  const raw = bytes(text(b64)[1], 42, "public key");
  if (raw.subarray(0, 2).toString() !== "Ed") throw new VerifyError("The public key is not an Ed25519 key.");
  return { keyId: raw.subarray(2, 10), key: raw.subarray(10) };
}

/** A minisign signature file, as the base64 latest.json holds it. */
export function parseSignature(b64) {
  const lines = text(b64);
  const raw = bytes(lines[1], 74, "signature");
  const comment = lines[2] ?? "";
  if (!comment.startsWith("trusted comment: ")) throw new VerifyError("The signature has no trusted comment.");
  const algorithm = raw.subarray(0, 2).toString();
  if (algorithm !== "ED" && algorithm !== "Ed") throw new VerifyError("The signature uses an unknown algorithm.");
  return {
    algorithm,
    keyId: raw.subarray(2, 10),
    signature: raw.subarray(10),
    trustedComment: comment.slice("trusted comment: ".length),
    globalSignature: bytes(lines[3], 64, "signature's trusted-comment signature"),
  };
}

function ed25519(rawKey, message, signature) {
  const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, rawKey]), format: "der", type: "spki" });
  return verify(null, message, key, signature);
}

/** Checks the key id and the signature over the trusted comment: everything but the file itself. */
export function verifySignatureFile(signatureB64, publicKeyB64 = PUBLIC_KEY) {
  const pub = parsePublicKey(publicKeyB64);
  const sig = parseSignature(signatureB64);
  if (!sig.keyId.equals(pub.keyId)) throw new VerifyError("The download was not signed with dummyPlane's key.");
  const signed = Buffer.concat([sig.signature, Buffer.from(sig.trustedComment)]);
  if (!ed25519(pub.key, signed, sig.globalSignature)) throw new VerifyError("The signature's comment does not match its signature.");
  return { pub, sig };
}

const blake2b = (path) =>
  new Promise((resolve, reject) => {
    const hash = createHash("blake2b512");
    createReadStream(path).on("data", (c) => hash.update(c)).on("error", reject).on("end", () => resolve(hash.digest()));
  });

/** Throws a VerifyError unless the file at `path` carries a good signature of dummyPlane's key. */
export async function verifyFile(path, signatureB64, publicKeyB64 = PUBLIC_KEY) {
  const { pub, sig } = verifySignatureFile(signatureB64, publicKeyB64);
  const message = sig.algorithm === "ED" ? await blake2b(path) : await readFile(path);
  if (!ed25519(pub.key, message, sig.signature)) throw new VerifyError("The download does not match its signature.");
  // minisign prints a key id with its bytes reversed.
  return { keyId: Buffer.from(pub.keyId).reverse().toString("hex").toUpperCase(), comment: sig.trustedComment };
}
