import { defineMessages, plural } from "@/i18n";
import type { Period } from "./spending";

/** The Usage page's words. Everything it counts is what was used, never what is left. */
export const usagePageMessages = defineMessages({
  title: "Usage",
  about: "What your agents used, chats and terminals alike",
  readAgo: (ago: string) => `Read ${ago}`,
  reading: "Reading…",
  again: "Read again",
  tryAgain: "Try again",

  ask: {
    title: "Read what your agents used?",
    what: "dummyPlane reads the sessions saved on this PC, and uses your Claude sign-in to ask Anthropic for your limits",
    allow: "Allow",
    notNow: "Not now",
    /** After "Not now", where the figures would stand. */
    denied: "Not read: you said not now",
    toggle: "Read what agents used",
    notSaved: "Your answer on usage was not saved",
  },

  limits: {
    title: "Limits",
    used: (percent: number) => `${percent}% used`,
    /** One account of several: "Claude · Work". */
    account: (cli: string, name: string) => `${cli} · ${name}`,
    resets: (clock: string) => `resets ${clock}`,
    nearly: "nearly reached",
    reached: "reached",
    old: (ago: string) => `read ${ago}`,
    noPlan: "Signed in without a plan, so there is no limit to show",
    failed: "The limits could not be read",
    notAgain: "The limits could not be read again: these are the last ones",
    none: "None known yet: they come with an agent's first answer",
    loading: "Reading your limits…",
  },

  spending: {
    title: "Cost and tokens",
    period: "Period",
    periods: { 1: "24 hours", 7: "7 days", 30: "30 days", 90: "90 days" } satisfies Record<Period, string>,
    cost: "Cost",
    costAbout: "at API prices; a plan is not billed by it",
    tokens: "Tokens",
    tokensAbout: "across chats and terminals",
    aDay: "Tokens a day",
    anHour: "Tokens an hour",
    peak: (tokens: string) => `peak ${tokens}`,
    now: "now",
    day: "Day",
    hour: "Hour",
    bar: (when: string, tokens: string) => `${when} · ${tokens}`,
    byModel: "By model",
    noPrice: "no price",
    counting: "Counting your agents' sessions…",
    empty: { 1: "Nothing used in the last 24 hours", 7: "Nothing used in the last 7 days", 30: "Nothing used in the last 30 days", 90: "Nothing used in the last 90 days" } satisfies Record<Period, string>,
    unpriced: (tokens: string) => `The cost is without ${tokens} tokens whose price is not known`,
    partial: "Some sessions could not be read: these figures are a minimum",
    noPrices: "The prices could not be read, so the cost is not complete",
    failed: "Could not count what was used",
    failedNext: "The engine that counts it did not answer",
    /** On a model's row: on hover and focus, always where no price is known; and always, in other words, where the price is the person's. */
    setPrice: "Set price",
    yourPrice: "Your price",
    setPriceOf: (model: string) => `Set the price of ${model}`,
    /** A model the person has counted as another one: it is in that one's row. */
    countedAs: (model: string) => `counted as ${model}`,
    change: "Change",
    changeOf: (model: string) => `Change what ${model} is counted as`,
    /** The engine is downloaded with the first chat, never by this page. */
    absent: "Counted by the chat engine, which comes with your first chat",
  },

  price: {
    title: (model: string) => `Price of ${model}`,
    about: "In US dollars for a million tokens. It counts for all past and future use",
    fields: { input: "Input", output: "Output", cacheRead: "Cache read", cacheWrite: "Cache write" },
    /** In an empty cache field: what it is then. */
    asInput: "As input",
    countedAs: "Or count it as another model",
    countedAsExample: "Model ID",
    countedAsAbout: "Its use then stands in that model's row, at that model's price",
    wrong: {
      missing: "Write the input and the output price; 0 is free",
      number: "Write each price as a number, 0 or more",
      circle: "It would be counted as itself: name another model",
    },
    usual: "Use the known price",
    cancel: "Cancel",
    save: "Save",
    notSaved: "The price was not saved",
  },

  detail: {
    title: "Detail",
    holds: "By agent, API time, lines changed, CO₂ and the prompt cache",
    byAgent: "By agent, 30 days",
    others: "Other Claude conversations",
    agentsLoading: "Reading Claude's sessions…",
    agentsFailed: "Could not read Claude's sessions",
    agentsNext: "Check that Claude's folder can be read, then try again",
    agentsEmpty: "No Claude session in the last 30 days",
    /** The sessions are read in the default folder alone. */
    defaultOnly: "The default Claude account alone",
    cutShort: "Not every session was read: these figures are a minimum",
    since: (terminals: number) => `Terminals since dummyPlane opened · ${plural(terminals, "session", "sessions")}`,
    cost: "Cost",
    apiTime: "API time",
    elapsed: "Elapsed time",
    lines: "Lines changed",
    co2: "CO₂, an estimate",
    co2Source: "CO₂ is an order of magnitude, from the claude-carbon factors (Jegham et al. 2025)",
    cliTokens: (cli: string) => `${cli} tokens`,
    cache: "Prompt cache",
    cold: "cold",
    warm: (ratioPercent: number | null, until: string | null) => `warm${ratioPercent !== null ? ` · ${ratioPercent}%` : ""}${until ? ` · until ${until}` : ""}`,
  },
});
