import { defineComponent } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { CodeView } from "./CodeView";

/**
 * `CodeBlock(language, codeString)`, the kit's own signature, drawn by the
 * app's `CodeView` (card B3 of the output-nodes plan): the Code Studio's
 * highlighter in the palette's colours, a copy button, a diff in the ok and
 * danger inks. The kit's own is react-syntax-highlighter with two fixed
 * themes that ignore the palette.
 */
export const CodeBlock = defineComponent({
  name: "CodeBlock",
  description: 'A block of code, copyable, highlighted for ts, js, tsx, json, css, html, rust, python, md. Language "diff" colours the + and - lines; "sh" shows a command.',
  props: z.object({ language: z.string(), codeString: z.string() }),
  component: ({ props }) => <CodeView code={props.codeString} language={props.language} />,
});
