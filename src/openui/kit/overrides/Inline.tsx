import { Hint } from "@/shell/buttons";
import { LINK_CLASS, renderInline, type MarkdownOptions } from "@/studio/markdown";
import { httpUrl, openLink } from "../../actions";

/**
 * The words of a table cell: inline Markdown (bold, code, a link), as the app's
 * own renderer reads it. A link opens through the opener and only if it is an
 * http(s) one; any other reads as its label. (The kit's own inline renderer
 * cannot be imported: it reaches a module its package does not ship.)
 */
const OPTIONS: MarkdownOptions = {
  link: (href, label, key) =>
    httpUrl(href) ? (
      <Hint key={key} label={<span className="break-all">{href}</span>}>
        <button type="button" className={LINK_CLASS} onClick={() => openLink(href)}>
          {label}
        </button>
      </Hint>
    ) : null,
};

export function Inline({ text }: { text: string }) {
  return <>{renderInline(text, OPTIONS)}</>;
}
