// dummyPlane's hook for Gemini CLI, run by the `dummyplane` extension (agents/gemini_extension.rs).
// Gemini starts it with the event's JSON on stdin and reads JSON from stdout; node is there because Gemini is.
//   SessionStart: hands the session its role, the text of DUMMYPLANE_ROLE_FILE, as additional context.
//   BeforeAgent, AfterAgent, Notification: tells dummyPlane's local server what the session is doing.
// What it needs comes in the terminal's environment, set by dummyPlane at each launch: DUMMYPLANE_ROLE_FILE,
// DUMMYPLANE_HOOK_URL, DUMMYPLANE_HOOK_TOKEN. Whatever fails, it answers `{}`: a hook must never stop the session.
import { readFileSync } from "node:fs";

const event = process.argv[2] ?? "";
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const body = Buffer.concat(chunks).toString("utf8");
const answer = (value) => process.stdout.write(JSON.stringify(value));

try {
  if (event === "SessionStart") {
    const file = process.env.DUMMYPLANE_ROLE_FILE;
    const role = file ? readFileSync(file, "utf8") : "";
    answer(role ? { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: role } } : {});
  } else {
    const url = process.env.DUMMYPLANE_HOOK_URL;
    if (url) {
      await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-dummyplane-token": process.env.DUMMYPLANE_HOOK_TOKEN ?? "" },
        body,
        signal: AbortSignal.timeout(3000),
      }).catch(() => {});
    }
    answer({});
  }
} catch {
  answer({});
}
