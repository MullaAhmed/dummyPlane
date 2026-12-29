#!/usr/bin/env node
// Which fields each of the page's commands carries, read from the page's own source as we patch it.
//
//   node t3/fields.mjs      writes t3/command-fields.json from vendor/t3code (t3/update.mjs runs it too): after a sync, or a change
//                           to our patch of the page's module (`SENDER`)
//
// The gate refuses a whole command for one field it does not list (t3/gate.json), and upstream adds fields freely: a waiting
// message could not be saved because of one. So what the page can send is written down here, and
// t3/commandFields.test.ts fails when the gate would refuse a field of it. The test needs no upstream source: it checks that
// the file was made from the upstream file and the patches t3/manifest.json names.
//
// Read as text, by TypeScript's parser: every command is an object with its `type`, made in one module (`SENDER`). A
// field behind a condition counts, as the page can send it. Where a whole input is spread, every field of the contract counts.
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { applyEdits } from "./edits.mjs";

export const SENDER = "packages/client-runtime/src/operations/commands.ts";
const CONTRACT = "packages/contracts/src/";
/** The contracts' own files, the one with the commands first. */
const contractFiles = (manifest) =>
  Object.keys(manifest.upstream)
    .filter((file) => file.startsWith(CONTRACT) && file.endsWith(".ts") && !file.endsWith(".test.ts"))
    .sort((a, b) => Number(b.endsWith("/orchestrationV2.ts")) - Number(a.endsWith("/orchestrationV2.ts")) || a.localeCompare(b));
const sha = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** What the file is made of: the contracts and the page's module as upstream has them, and our edits on that one. */
export function madeOf(manifest) {
  return { contracts: sha(contractFiles(manifest).map((file) => [file, manifest.upstream[file]])), sender: manifest.upstream[SENDER], edits: sha(manifest.patches[SENDER]?.edits ?? []) };
}

const parse = (name, text) => ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
const bare = (node) => (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) ? bare(node.expression) : node);
const nameOf = (property) => (property.name && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) ? property.name.text : undefined);
const walk = (node, visit) => {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
};

/** Every command of the contract, with the fields its schema has. `texts`: the contracts' files, the one with the commands first. */
export function contractFields(texts) {
  const found = {};
  const sources = texts.map((text) => parse("contract.ts", text));
  const [source] = sources;
  const constants = new Map(sources.toReversed().flatMap((one) => one.statements.filter(ts.isVariableStatement).flatMap((each) => each.declarationList.declarations.map((made) => [made.name.getText(), made.initializer]))));
  /** A shape's fields; `...Name` are those of the object of that name, `...Name.fields` those of that struct. */
  const fieldsOf = (shape) =>
    shape.properties.flatMap((property) => {
      const name = nameOf(property);
      if (name !== undefined) return [name];
      const named = ts.isSpreadAssignment(property) ? property.expression.getText().replace(/\.fields$/, "") : "";
      let made = bare(constants.get(named));
      if (made && ts.isCallExpression(made) && made.expression.getText() === "Schema.Struct") made = made.arguments[0];
      if (!made || !ts.isObjectLiteralExpression(made)) throw new Error(`fields that are not written out: ${property.getText()}`);
      return fieldsOf(made);
    });
  walk(source, (node) => {
    if (!ts.isVariableDeclaration(node) || node.name.getText() !== "OrchestrationV2Command" || !node.initializer) return;
    walk(node.initializer, (call) => {
      if (!ts.isCallExpression(call) || call.expression.getText() !== "Schema.Struct") return;
      const shape = call.arguments[0];
      if (!shape || !ts.isObjectLiteralExpression(shape)) return;
      const type = shape.properties.find((property) => nameOf(property) === "type")?.initializer;
      if (!type || !ts.isCallExpression(type) || !ts.isStringLiteral(type.arguments[0])) return;
      // A struct inside a command (a dispatch mode) has a type too: the outer one was met first, and its own are its.
      let up = call.parent;
      while (up && !(ts.isCallExpression(up) && up.expression.getText() === "Schema.Struct")) up = up.parent === node ? undefined : up.parent;
      if (up) return;
      found[type.arguments[0].text] = fieldsOf(shape).filter((field) => field !== "type");
    });
  });
  return found;
}

/** The shapes an object may take: its fields, by the `type` it says. A condition gives one for each side. */
function shapesOf(node, contract) {
  const value = bare(node);
  if (ts.isConditionalExpression(value)) return [...shapesOf(value.whenTrue, contract), ...shapesOf(value.whenFalse, contract)];
  if (ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return [{ fields: [] }, ...shapesOf(value.right, contract)];
  if (!ts.isObjectLiteralExpression(value)) return [{ fields: [], whole: value.getText() }];
  let shapes = [{ fields: [] }];
  for (const property of value.properties) {
    if (ts.isSpreadAssignment(property)) {
      const inner = shapesOf(property.expression, contract);
      shapes = shapes.flatMap((shape) => inner.map((one) => ({ type: one.type ?? shape.type, whole: one.whole ?? shape.whole, fields: [...shape.fields, ...one.fields] })));
    } else {
      const name = nameOf(property);
      if (name === undefined) throw new Error(`a field with no name of its own: ${property.getText()}`);
      const said = name === "type" && property.initializer ? bare(property.initializer) : undefined;
      for (const shape of shapes) {
        if (name === "type") shape.type = said && ts.isStringLiteral(said) ? said.text : shape.type;
        else shape.fields.push(name);
      }
    }
    // Many conditions make many shapes, of which only the type and all the fields matter.
    const byType = new Map();
    for (const shape of shapes) {
      const same = byType.get(shape.type);
      if (same) Object.assign(same, { whole: same.whole ?? shape.whole, fields: [...new Set([...same.fields, ...shape.fields])] });
      else byType.set(shape.type, shape);
    }
    shapes = [...byType.values()];
  }
  return shapes;
}

/** The objects inside a command that the gate reads too (`nestedFields`), and that this module writes out field by field. */
const INSIDE = ["dispatchMode", "workspaceStrategy", "initialMessage"];

/** What the page may put in each of those: where it is written in its place, or under its own name before. */
export function insideFields(text) {
  const inside = Object.fromEntries(INSIDE.map((name) => [name, new Set()]));
  walk(parse("commands.ts", text), (node) => {
    if (!(ts.isPropertyAssignment(node) || ts.isVariableDeclaration(node)) || !node.initializer) return;
    const into = inside[node.name.getText()];
    if (!into) return;
    for (const shape of shapesOf(node.initializer, {})) for (const field of [...(shape.type === undefined ? [] : ["type"]), ...shape.fields]) into.add(field);
  });
  return Object.fromEntries(INSIDE.map((name) => {
    if (inside[name].size === 0) throw new Error(`no ${name} in ${SENDER}`);
    return [name, [...inside[name]]];
  }));
}

/** Every command the page makes, with the fields it may put in it; a project's changes, and a launch, which are methods of their own. */
export function sentFields(text, contract) {
  const source = parse("commands.ts", text);
  const commands = {};
  const projects = {};
  let launch = null;
  const add = (type, fields) => (commands[type] = [...new Set([...(commands[type] ?? []), ...fields])]);
  walk(source, (node) => {
    if (!ts.isCallExpression(node)) return;
    const called = node.expression.getText();
    // `simpleThreadCommand("thread.archive", input)`: what that function puts in one, whichever it is.
    if (called === "simpleThreadCommand" && ts.isStringLiteral(node.arguments[0])) {
      const made = source.statements.find((one) => (ts.isVariableStatement(one) ? one.declarationList.declarations.some((each) => each.name.getText() === called) : ts.isFunctionDeclaration(one) && one.name?.text === called));
      if (!made) throw new Error(`no ${called} in ${SENDER}`);
      const fields = new Set();
      walk(made, (inner) => {
        if (ts.isCallExpression(inner) && inner.expression.getText() === "dispatch") for (const shape of shapesOf(inner.arguments[0], contract)) for (const field of shape.whole ? contract[node.arguments[0].text] : shape.fields) fields.add(field);
      });
      if (fields.size === 0) throw new Error(`${called} sends nothing this can read`);
      return add(node.arguments[0].text, fields);
    }
    if (called === "dispatch" || called === "dispatchMessage") {
      const object = bare(node.arguments[0]);
      if (!ts.isObjectLiteralExpression(object)) return;
      for (const shape of shapesOf(object, contract)) {
        if (shape.type === undefined) continue;
        if (!contract[shape.type]) throw new Error(`${shape.type} is no command of the contract`);
        add(shape.type, shape.whole ? [...shape.fields, ...contract[shape.type]] : shape.fields);
      }
    }
    if (called === "mutateProject") {
      for (const shape of shapesOf(node.arguments[0], contract)) {
        if (shape.type === undefined || shape.whole) throw new Error(`a project's change this cannot read: ${node.getText().slice(0, 80)}`);
        projects[shape.type] = [...new Set([...(projects[shape.type] ?? []), ...shape.fields])];
      }
    }
    if (called === "request" && /\.launchThread$/.test(node.arguments[0]?.getText() ?? "")) launch = shapesOf(node.arguments[1], contract).flatMap((shape) => shape.fields);
  });
  if (launch === null) throw new Error(`no launch in ${SENDER}`);
  return { commands, projects, launch: [...new Set(launch)] };
}

/** The commands' types a source names anywhere in an object, for those `sentFields` did not read. */
export function typesNamed(text, contract) {
  const named = new Set();
  walk(parse("commands.ts", text), (node) => {
    if (ts.isPropertyAssignment(node) && nameOf(node) === "type") {
      const said = bare(node.initializer);
      if (ts.isStringLiteral(said) && contract[said.text]) named.add(said.text);
    }
  });
  return named;
}

const sorted = (record) => Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)).map(([key, fields]) => [key, [...fields].sort()]));

/** What t3/command-fields.json holds. `read` gives an upstream file's text. */
export function fieldsFile(manifest, read) {
  const contract = contractFields(contractFiles(manifest).map(read));
  const patched = applyEdits(read(SENDER).replaceAll("\r\n", "\n"), manifest.patches[SENDER]?.edits ?? []);
  if (!patched.ok) throw new Error(`a patch of ${SENDER} no longer fits: ${patched.find}`);
  const { commands, projects, launch } = sentFields(patched.code, contract);
  const missed = [...typesNamed(patched.code, contract)].filter((type) => !commands[type]);
  if (missed.length > 0) throw new Error(`made in a way this does not read: ${missed.join(", ")}`);
  return {
    comment: "Written by t3/fields.mjs. commands: the fields the page may put in each command it sends, our patches made; projects: those of projects.mutate; launch: those of orchestration.launchThread; inside: those of the objects in them. t3/commandFields.test.ts holds them against t3/gate.json.",
    madeOf: madeOf(manifest),
    launch: [...launch].sort(),
    inside: sorted(insideFields(patched.code)),
    projects: sorted(projects),
    commands: sorted(commands),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const manifest = JSON.parse(fs.readFileSync(path.join(here, "manifest.json"), "utf8"));
  const file = fieldsFile(manifest, (name) => fs.readFileSync(path.join(here, "..", "vendor", "t3code", name), "utf8"));
  fs.writeFileSync(path.join(here, "command-fields.json"), `${JSON.stringify(file, null, 2)}\n`);
  console.log(`t3/command-fields.json: ${Object.keys(file.commands).length} commands`);
}
