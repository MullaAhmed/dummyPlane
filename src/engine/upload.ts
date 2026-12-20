import { messages } from "@/i18n";
import { engineMessages } from "./messages";

/** How long a transfer may stand still. One that moves takes the time it needs. */
const STALL = 60_000;

/** Sends a file's bytes to the engine, at the address it gave for them. By hand, since `fetch` does not say how far it is. */
export function uploadBytes(url: string, file: File, progress: (share: number) => void, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error(messages(engineMessages).files.cut));
    const request = new XMLHttpRequest();
    request.open("POST", url, true);
    request.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    let timer = setTimeout(() => request.abort(), STALL);
    request.upload.addEventListener("progress", (event) => {
      clearTimeout(timer);
      timer = setTimeout(() => request.abort(), STALL);
      if (event.lengthComputable && event.total > 0) progress(event.loaded / event.total);
    });
    request.addEventListener("loadend", () => clearTimeout(timer));
    request.addEventListener("load", () => (request.status >= 200 && request.status < 300 ? resolve() : reject(new Error(messages(engineMessages).files.refused(request.status)))));
    request.addEventListener("error", fail);
    request.addEventListener("abort", fail);
    signal.addEventListener("abort", () => request.abort());
    request.send(file);
  });
}
