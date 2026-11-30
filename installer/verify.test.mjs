import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parsePublicKey, parseSignature, PUBLIC_KEY, VerifyError, verifyFile, verifySignatureFile } from "./lib/verify.mjs";

const b64 = (x) => Buffer.from(x).toString("base64");
const live = JSON.parse(readFileSync(new URL("./fixtures/latest-v0.5.0.json", import.meta.url), "utf8"));
const config = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
const realSignatures = [live.platforms["windows-x86_64-nsis"].signature, live.platforms["darwin-aarch64-app"].signature];

/** A key pair in minisign's shapes. */
function makeKey(keyId = randomBytes(8)) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  const file = `untrusted comment: minisign public key\n${b64(Buffer.concat([Buffer.from("Ed"), keyId, raw]))}\n`;
  return { privateKey, keyId, publicKey: b64(file) };
}

/** What Tauri's signer writes, as base64: the file prehashed ("ED") or not ("Ed"). */
function signFile(key, content, { algorithm = "ED", comment = "timestamp:1\tfile:app.exe\tversion:1.0.0" } = {}) {
  const message = algorithm === "ED" ? createHash("blake2b512").update(content).digest() : content;
  const signature = sign(null, message, key.privateKey);
  const global = sign(null, Buffer.concat([signature, Buffer.from(comment)]), key.privateKey);
  const line = b64(Buffer.concat([Buffer.from(algorithm), key.keyId, signature]));
  return b64(`untrusted comment: signature from tauri secret key\n${line}\ntrusted comment: ${comment}\n${b64(global)}\n`);
}

describe("the embedded public key", () => {
  it("is plugins.updater.pubkey of src-tauri/tauri.conf.json", () => {
    expect(PUBLIC_KEY).toBe(config.plugins.updater.pubkey);
  });

  it("is an Ed25519 key with the id minisign shows", () => {
    const { keyId, key } = parsePublicKey(PUBLIC_KEY);
    expect(key).toHaveLength(32);
    expect(Buffer.from(keyId).reverse().toString("hex").toUpperCase()).toBe("B3B52F5018945E86");
  });
});

describe("a real v0.5.0 signature", () => {
  it("parses: prehashed, with the file's name in its trusted comment", () => {
    const sig = parseSignature(live.platforms["windows-x86_64-nsis"].signature);
    expect(sig.algorithm).toBe("ED");
    expect(sig.signature).toHaveLength(64);
    expect(sig.trustedComment).toMatch(/file:dummyPlane_0\.5\.0_x64-setup\.exe\tversion:0\.5\.0$/);
    expect(parseSignature(live.platforms["darwin-aarch64-app"].signature).trustedComment).toMatch(/file:dummyPlane\.app\.tar\.gz/);
  });

  it("carries the key's id and a global signature that verifies against the real key", () => {
    for (const s of realSignatures) {
      const { pub, sig } = verifySignatureFile(s);
      expect(sig.keyId.equals(pub.keyId)).toBe(true);
    }
  });

  it("is refused when its trusted comment is changed", () => {
    const text = Buffer.from(realSignatures[0], "base64").toString();
    const forged = b64(text.replace("version:0.5.0", "version:9.9.9"));
    expect(() => verifySignatureFile(forged)).toThrow(/comment does not match/);
  });

  it("is refused for a file that is not the one it signed", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dummyplane-verify-"));
    try {
      const file = join(dir, "not-the-setup.exe");
      await writeFile(file, "something else");
      await expect(verifyFile(file, realSignatures[0])).rejects.toThrow(/does not match its signature/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("verifyFile", () => {
  let dir;
  const content = randomBytes(4096);
  const key = makeKey();
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "dummyplane-verify-"));
    await writeFile(join(dir, "good.bin"), content);
    const tampered = Buffer.from(content);
    tampered[1000] ^= 1; // one flipped bit
    await writeFile(join(dir, "tampered.bin"), tampered);
    await writeFile(join(dir, "truncated.bin"), content.subarray(0, 4095));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("accepts a file with a good signature, prehashed or not", async () => {
    for (const algorithm of ["ED", "Ed"]) {
      const result = await verifyFile(join(dir, "good.bin"), signFile(key, content, { algorithm }), key.publicKey);
      expect(result.keyId).toBe(Buffer.from(key.keyId).reverse().toString("hex").toUpperCase());
      expect(result.comment).toContain("version:1.0.0");
    }
  });

  it("refuses a tampered or truncated file", async () => {
    for (const algorithm of ["ED", "Ed"]) {
      const signature = signFile(key, content, { algorithm });
      await expect(verifyFile(join(dir, "tampered.bin"), signature, key.publicKey)).rejects.toThrow(VerifyError);
      await expect(verifyFile(join(dir, "truncated.bin"), signature, key.publicKey)).rejects.toThrow(/does not match its signature/);
    }
  });

  it("refuses a wrong key id, before it reads the file", async () => {
    const other = makeKey();
    await expect(verifyFile(join(dir, "does-not-exist.bin"), signFile(other, content), key.publicKey)).rejects.toThrow(/not signed with dummyPlane's key/);
    // and with the real key: a file signed by any other key
    await expect(verifyFile(join(dir, "good.bin"), signFile(other, content))).rejects.toThrow(/not signed with dummyPlane's key/);
  });

  it("refuses another key's signature that claims dummyPlane's key id", async () => {
    const impostor = makeKey(key.keyId);
    await expect(verifyFile(join(dir, "good.bin"), signFile(impostor, content), key.publicKey)).rejects.toThrow(/comment does not match/);
  });

  it("refuses a signature that is garbage", async () => {
    for (const bad of ["", "not base64 at all", b64("untrusted comment: x\nAAAA\ntrusted comment: y\nAAAA\n"), b64("untrusted comment: x\n")]) {
      await expect(verifyFile(join(dir, "good.bin"), bad, key.publicKey)).rejects.toThrow(VerifyError);
    }
  });
});
