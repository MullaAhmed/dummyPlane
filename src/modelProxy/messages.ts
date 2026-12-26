import type { Speaks, Tried, Went } from "@/ipc/modelProxy";
import { defineMessages } from "@/i18n";

const WAY: Record<Tried["speaks"], string> = { anthropic: "Anthropic", openai: "OpenAI" };
const WENT: Record<Went, (status: number | null) => string> = {
  works: () => "it answers and takes the key",
  refused: (status) => `it refuses the key (${status})`,
  notThere: (status) => `nothing at this address (${status}). Check the address, or what it speaks`,
  moved: (status) => `it sends calls to another address (${status}), which dummyPlane does not follow with your key`,
  notApi: () => "it answers with a page, not a model. It may ask for a sign-in",
  trouble: (status) => `it has a problem of its own (${status})`,
  unreachable: () => "no answer. Check the address and your connection",
};

export const modelProxyMessages = defineMessages({
  group: "Model proxy",
  toggle: "Call models through your own proxy",
  hint: "Every agent uses this address and key, never your own accounts",
  first: "Save an address and a key first",
  more: "What agents see, and what changes",
  about: [
    "Agents never get your key. dummyPlane keeps it, and gives each agent a pass that works only through dummyPlane, for model calls, while it runs. An agent can spend through your proxy with it.",
    "Windows keeps the key in its Credential Manager. A program you run, and so an agent that runs commands as you, could ask Windows for it.",
    "A chat takes the proxy up, or leaves it, at its next message. An agent in a terminal does when you restart it.",
    "If the proxy does not answer, agents stop with an error. They do not go on with your own accounts.",
    "Remote Control and the usage meter need your own Claude account: they do not work through a proxy.",
  ],
  url: "Address",
  urlExample: "https://gateway.example.com",
  key: "Key",
  keySet: "Kept by Windows. Type to replace it",
  keyNew: "Paste the key",
  speaks: "It speaks",
  ways: { anthropic: "Anthropic", openai: "OpenAI", both: "Both" } satisfies Record<Speaks, string>,
  waysHint: { anthropic: "For Claude Code and opencode", openai: "For Codex", both: "For Claude Code, opencode and Codex" } satisfies Record<Speaks, string>,
  save: "Save",
  test: "Test",
  testing: "Testing…",
  forget: "Forget…",
  forgetTitle: "Forget the proxy?",
  forgetText: "Its address and key are removed from this PC. New agents use your own accounts.",
  forgetYes: "Forget",
  forgetNo: "Cancel",
  saved: "Proxy saved",
  forgotten: "Proxy forgotten",
  failed: "Could not change the proxy",
  went: (tried: Tried) => `${WAY[tried.speaks]}: ${WENT[tried.went](tried.status)}`,
  /** On, of the tools of this PC it does not serve. */
  notServed: (tools: string) => `Not through your proxy, so they do not start while it is on: ${tools}`,
  windowsOnly: "On Windows only, for now",
  /** Two words on a tool's row, under Advanced. */
  through: "Through your proxy",
  notThrough: "Not through your proxy",
});
