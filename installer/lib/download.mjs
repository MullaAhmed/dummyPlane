// Downloads a file to disk, with a progress line when a person is watching.
import { createWriteStream } from "node:fs";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const mb = (n) => (n / 1048576).toFixed(1);

/** @param {string} url @param {string} dest @param {{ fetchImpl?: typeof fetch, tty?: boolean }} [opts] */
export async function download(url, dest, { fetchImpl = fetch, tty = process.stdout.isTTY } = {}) {
  let res;
  try {
    res = await fetchImpl(url, { redirect: "follow" });
  } catch (e) {
    throw new Error(`Could not download ${url} (${e.cause?.code ?? e.message}).`);
  }
  if (!res.ok || !res.body) throw new Error(`GitHub answered ${res.status} for ${url}.`);

  const total = Number(res.headers.get("content-length")) || 0;
  let got = 0;
  let shown = 0;
  const count = new Transform({
    transform(chunk, _enc, done) {
      got += chunk.length;
      if (tty && Date.now() - shown > 100) {
        shown = Date.now();
        process.stdout.write(`\r  ${total ? `${Math.floor((got / total) * 100)}%  ` : ""}${mb(got)}${total ? ` / ${mb(total)}` : ""} MB `);
      }
      done(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(res.body), count, createWriteStream(dest));
  } finally {
    if (tty) process.stdout.write("\r\x1b[K");
  }
  if (total && got !== total) throw new Error(`The download stopped at ${mb(got)} of ${mb(total)} MB. Try again.`);
  return got;
}
