import { defineComponent } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { LOCAL_PATH } from "@/ipc/outputImage";
import { Picture, Placeholder, thumbnailWidth } from "../../image";

/**
 * `Image(alt, src, caption?, width?)`: a picture from a file of this machine,
 * as the old Image drew it (card B4 of the output-nodes plan): a thumbnail the
 * user clicks to see larger, read by the one command that answers for image
 * files (`../../imageCache.ts`), with the placeholders that say why a file is
 * not there. The kit's own takes a URL, and the CSP allows none (`img-src
 * 'self' data: blob:`): a web address shows "Web images are not shown in
 * dummyPlane", and a path that is not absolute and local says so.
 */

const WEB = /^https?:\/\//i;

/** A placeholder at the thumbnail's width with its caption under it, as a picture that failed to load has it. */
function Refused({ reason, alt, path, caption, width }: { reason: "web" | "path"; alt: string; path: string; caption?: string; width?: number }) {
  return (
    <figure data-image className="m-0 flex max-w-full min-w-0 flex-col gap-1 self-start" style={{ width: thumbnailWidth(width) }}>
      <Placeholder reason={reason} alt={alt} path={path} />
      {caption && (
        <figcaption className="line-clamp-2 text-xs break-words text-dp-text-2" title={caption}>
          {caption}
        </figcaption>
      )}
    </figure>
  );
}

export function ImageView({ alt, src, caption, width }: { alt: string; src?: string; caption?: string; width?: number }) {
  const path = (src ?? "").trim();
  if (WEB.test(path)) return <Refused reason="web" alt={alt} path={path} caption={caption} width={width} />;
  if (!LOCAL_PATH.test(path)) return <Refused reason="path" alt={alt} path={path} caption={caption} width={width} />;
  return <Picture path={path} alt={alt} caption={caption} width={width} />;
}

export const Image = defineComponent({
  name: "Image",
  description:
    'A picture from a file on this machine, drawn as a thumbnail the user clicks to enlarge: Image("Home, 375 px, dark", "D:/shots/home-375-dark.png", "optional caption", 160). src: absolute, local, with forward slashes (in a string \\n and \\t are escapes), png, jpg, jpeg, webp or gif, 20 MB at most; alt: what it shows; width: the thumbnail\'s pixels, 48 to 520, 160 by default. A web address, a missing or a refused file shows a small placeholder saying why. In a Table cell, put an Image and its Tag in a Stack.',
  props: z.object({ alt: z.string(), src: z.string().optional(), caption: z.string().optional(), width: z.number().optional() }),
  component: ({ props }) => <ImageView alt={props.alt} src={props.src} caption={props.caption} width={props.width} />,
});
