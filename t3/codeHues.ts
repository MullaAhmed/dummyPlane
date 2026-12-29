// Code in the app's window takes the app's six hues, as its editor and its files do (src/studio/syntaxTheme.ts), where the
// page has a palette of its own: pink, violet, orange. The page's theme names what each part of code is; each part takes the
// colour the app gives the same part. They then pass through what makes the page's own colours read on its grounds
// (./readableCode.ts, its lib/readableSyntaxTheme.ts). In a browser of the person's the page keeps its own.
import { SYNTAX_HUES } from "../src/studio/syntaxHues";

type Scheme = "dark" | "light";
type Style = string | { color?: string };
type Theme = { style: { syntax?: Record<string, Style> } };

/** The inks code is written in between its hues: the text roles of each palette (src/theme/tokens.css), as they are before any lift. */
const INKS = {
  dark: { ink: "#F4F4F1", second: "#C9CACD", third: "#ADAFB5" },
  light: { ink: "#173F32", second: "#315344", third: "#4D6859" },
} as const;

type Part = keyof (typeof SYNTAX_HUES)["calm"] | keyof (typeof INKS)["dark"];

/** Each part of code, the most particular first: the first that is the scope, or that it is a kind of, names its colour. */
const PARTS: [scopes: string[], part: Part][] = [
  [["string.escape", "string.special", "string.regex"], "red"],
  [["string.special.symbol", "string.plain", "plain_value", "constant", "number", "boolean", "value", "unit", "color", "variant", "markup.bold"], "yellow"],
  [["string", "template_string", "text.literal", "markup.raw"], "green"],
  [["keyword.operator", "operator", "punctuation"], "second"],
  [["keyword", "at_keyword", "punctuation.special", "preproc"], "magenta"],
  [["function", "method_definition", "id_name", "selector.id", "markup.link", "link_text", "link_uri"], "blue"],
  [["type", "constructor", "class", "class_name", "selector", "enum", "namespace", "tag", "tag_name", "title", "markup.heading"], "cyan"],
  [["comment", "decorator", "markup.quote", "markup.strikethrough"], "third"],
  [["variable", "property", "property_name", "property_identifier", "shorthand_property_identifier", "shorthand_property_identifier_pattern", "attribute", "this", "self", "label", "embedded", "markup"], "ink"],
];

const kindOf = (scope: string, of: string) => scope === of || scope.startsWith(`${of}.`);

/** The app's colour for a part of code the page's theme names; undefined for what the app has none for (a diff's marks). */
export function appHue(scope: string, scheme: Scheme): string | undefined {
  // The longest name that fits: "string.special.symbol" is a constant, though it is a "string.special" too.
  const found = PARTS.flatMap(([scopes, part]) => scopes.filter((of) => kindOf(scope, of)).map((of) => [of.length, part] as const)).sort((a, b) => b[0] - a[0])[0]?.[1];
  if (!found) return undefined;
  return found in INKS.dark ? INKS[scheme][found as keyof (typeof INKS)["dark"]] : SYNTAX_HUES[scheme === "dark" ? "expressive" : "calm"][found as keyof (typeof SYNTAX_HUES)["calm"]];
}

/** The page's code theme in the app's colours, in the app's window; as it is anywhere else. */
export function inAppHues<T extends Theme>(theme: T, scheme: Scheme, inWindow = (globalThis as { __dpBridge?: { inWindow?: boolean } }).__dpBridge?.inWindow === true): T {
  if (!inWindow) return theme;
  const syntax = Object.fromEntries(
    Object.entries(theme.style.syntax ?? {}).map(([scope, style]) => {
      const color = appHue(scope, scheme);
      return [scope, !color ? style : typeof style === "string" ? color : { ...style, color }];
    }),
  );
  return { ...theme, style: { ...theme.style, syntax } };
}
