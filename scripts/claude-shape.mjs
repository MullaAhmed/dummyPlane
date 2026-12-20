// Makes src-tauri/src/agents/claude_shape.json, the shapes of Claude Code's settings (agents/claude_shape.rs), from the schema
// published at https://json.schemastore.org/claude-code-settings.json (Apache-2.0): its texts taken out, one setting a line.
// usage: node scripts/claude-shape.mjs <the schema's file>
import { readFileSync, writeFileSync } from "node:fs";

const TEXTS = new Set(["description", "examples", "default", "markdownDescription", "$comment", "deprecationMessage", "markdownDeprecationMessage", "deprecated", "title", "$schema", "$id", "allowTrailingCommas"]);
const NAMED = new Set(["properties", "$defs"]);

const bare = (schema, named = false) => {
  if (Array.isArray(schema)) return schema.map((one) => bare(one));
  if (typeof schema !== "object" || schema === null) return schema;
  return Object.fromEntries(Object.entries(schema).filter(([word]) => named || !TEXTS.has(word)).map(([word, said]) => [word, bare(said, NAMED.has(word))]));
};

const { properties, $defs } = bare(JSON.parse(readFileSync(process.argv[2], "utf8")));
// Claude Code passes over a rule it does not know: the names of today's tools are no shape.
$defs.permissionRule = { type: "string", minLength: 1 };
// A variable takes any text, whatever is advised for it, and Claude Code writes a number or a switch out as one (tried on 2.1.353).
properties.env = { type: "object", additionalProperties: { anyOf: [{ type: "string" }, { type: "number" }, { type: "boolean" }] } };
// Heard since 2.1.332, and not in the schema yet.
properties.hooks.properties.PreSkillShellCommand ??= properties.hooks.properties.PreToolUse;
// Where Claude Code is stricter than its schema: one of these, and it passes over the file (tried on 2.1.353, every other setting
// held with values its shape allows).
const { permissions, sandbox, spinnerVerbs } = properties;
permissions.properties.defaultMode.enum = permissions.properties.defaultMode.enum.filter((mode) => mode !== "delegate");
spinnerVerbs.required = ["mode", "verbs"];
const { files, envVars } = sandbox.properties.credentials.properties;
files.items.properties.path.minLength = 1;
envVars.items.properties.name.pattern = "^[A-Za-z_][A-Za-z0-9_]*$";
for (const path of Object.values(sandbox.properties.network.properties.tlsTerminate.properties)) path.minLength = 1;
const npmNames = (shape) => {
  if (typeof shape !== "object" || shape === null) return;
  if (shape.properties?.source?.const === "npm") shape.properties.package.pattern = "^(@[a-z0-9][a-z0-9._~-]*/)?[a-z0-9][a-z0-9._~-]*$";
  Object.values(shape).forEach(npmNames);
};
npmNames(properties);

const lines = (map) => Object.entries(map).map(([name, shape]) => `    ${JSON.stringify(name)}: ${JSON.stringify(shape)}`).join(",\n");
const from = "Claude Code's settings, from json.schemastore.org/claude-code-settings.json (Apache-2.0), by scripts/claude-shape.mjs";
writeFileSync(new URL("../src-tauri/src/agents/claude_shape.json", import.meta.url), `{\n  "$comment": ${JSON.stringify(from)},\n  "$defs": {\n${lines($defs)}\n  },\n  "properties": {\n${lines(properties)}\n  }\n}\n`);
