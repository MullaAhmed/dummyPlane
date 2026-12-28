import { useEffect, useState } from "react";
import { useTheme } from "@/app/theme";
import { useMessages } from "@/i18n";
import { pictureOf, type DiagramPicture } from "./diagramPicture";
import { openuiMessages } from "./messages";

/** A Mermaid block drawn (`./diagramPicture.ts`); its source until it is, and for good when it cannot be. */
export function Diagram({ source }: { source: string }) {
  const t = useMessages(openuiMessages);
  const theme = useTheme();
  const [picture, setPicture] = useState<DiagramPicture | null>(null);
  useEffect(() => {
    let left = false;
    void pictureOf(source, theme).then((made) => !left && setPicture(made));
    return () => void (left = true);
  }, [source, theme]);
  if (!picture) {
    return (
      <pre className="overflow-x-auto rounded-md border border-dp-line bg-dp-field p-2">
        <code className="font-mono text-xs" data-lang="mermaid">
          {source}
        </code>
      </pre>
    );
  }
  return (
    <div data-diagram="" className="max-h-[32rem] overflow-auto rounded-md border border-dp-line bg-dp-field p-2">
      <img src={picture.url} alt={t.diagram(source)} width={picture.width} height={picture.height} className="mx-auto h-auto max-w-full" />
    </div>
  );
}
