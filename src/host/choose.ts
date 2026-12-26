// The one place the host is chosen, imported by each page before anything asks for it.
import { setHost } from ".";
import { plainHost } from "./plain";

if (!("__TAURI_INTERNALS__" in window)) setHost(plainHost());
