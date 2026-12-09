import { defineComponent } from "@openuidev/react-lang";
import { MarkDownRenderer as KitMarkdown } from "@openuidev/react-ui/MarkDownRenderer";
import type { ComponentProps, ElementType } from "react";
import remarkGfm from "remark-gfm";
import { z } from "zod/v4";
import { useMessages } from "@/i18n";
import { LOCAL_PATH } from "@/ipc/outputImage";
import { httpUrl, openLink } from "../../actions";
import { Picture } from "../../image";
import { openuiMessages } from "../../messages";
import { CodeView } from "./CodeView";

/**
 * `MarkDownRenderer(textMarkdown, variant?)`, drawn by the kit's own renderer
 * with what dummyPlane adds (card B2 of the output-nodes plan):
 *
 * - GFM. The kit's MarkDownRenderer has none, so its tables showed as raw
 *   pipes; with it a table is drawn with the kit's own table parts, the same
 *   look as a Table.
 * - A link goes through the opener, and only an http(s) one: any other reads as
 *   its label. The kit's `<a target="_blank">` never calls preventDefault.
 * - A picture is a file of this machine, as an Image: a local path shows as a
 *   thumbnail, anything else (a web address) says "Web images are not shown".
 * - Code is the app's `CodeView`, not react-syntax-highlighter's fixed themes.
 */

type Props<T extends ElementType> = ComponentProps<T> & { node?: unknown };

function Link({ href, children }: Props<"a">) {
  const url = httpUrl(href);
  if (!url) return <>{children}</>;
  return (
    <a
      href={url}
      rel="noopener noreferrer"
      className="openui-markdown-renderer-link"
      onClick={(event) => {
        event.preventDefault();
        openLink(url);
      }}
    >
      {children}
    </a>
  );
}

function Img({ src, alt }: Props<"img">) {
  const t = useMessages(openuiMessages);
  if (typeof src === "string" && LOCAL_PATH.test(src)) return <Picture path={src} alt={alt ?? ""} />;
  return (
    <span data-image-placeholder="web" role="img" aria-label={`${alt || "Image"}: ${t.imageWeb}`} className="inline-block rounded-sm border border-dashed border-dp-line px-1.5 py-0.5 text-xs text-dp-text-3">
      {t.imageWeb}
    </span>
  );
}

function Code({ className, children, node: _node, ...rest }: Props<"code">) {
  const match = /language-([\w-]+)/.exec(className ?? "");
  const text = String(children ?? "");
  if (match || (!className && text.includes("\n"))) return <CodeView code={text.replace(/\n$/, "")} language={match?.[1] ?? "text"} />;
  return (
    <code className={["openui-markdown-renderer-code", className].filter(Boolean).join(" ")} {...rest}>
      {children}
    </code>
  );
}

/** The options the kit's renderer takes: what react-markdown reads. */
const OPTIONS = {
  remarkPlugins: [remarkGfm],
  // react-markdown drops an address whose scheme it does not know (D:/shots/a.png reads as scheme "d"): Link and Img judge each one themselves.
  urlTransform: (url: string) => url,
  components: {
    a: Link,
    img: Img,
    code: Code,
    // A fence is drawn by CodeView, which has its own block: no <pre> around it.
    pre: ({ children }: Props<"pre">) => <>{children}</>,
  },
};

/** Markdown as the output draws it: the kit's renderer with the options above. */
export function Markdown({ text, variant }: { text: string; variant?: "clear" | "card" | "sunk" }) {
  return <KitMarkdown textMarkdown={text} variant={variant} options={OPTIONS as never} />;
}

export const MarkDownRenderer = defineComponent({
  name: "MarkDownRenderer",
  description: "A block of Markdown: headings, lists, tables, quotes, fenced code. Longer text goes folded in an Accordion. No HTML, no web images.",
  props: z.object({ textMarkdown: z.string(), variant: z.enum(["clear", "card", "sunk"]).optional() }),
  component: ({ props }) => <Markdown text={props.textMarkdown} variant={props.variant} />,
});
