import { defineComponent } from "@openuidev/react-lang";
import { Accordion as KitAccordion, AccordionContent, AccordionItem as KitItem, AccordionTrigger } from "@openuidev/react-ui/Accordion";
import { useState } from "react";
import { z } from "zod/v4";
import { AccordionItem } from "./Items";

/**
 * `Accordion([AccordionItem(value, trigger, content)])`, the kit's own
 * signature and look, **folded when it first draws**. The kit's renderer opens
 * the first section on mount (and the newest as a chat answer streams in), as
 * a chat does; an output's Accordion is the detail the answer does not need,
 * so its sections stay shut until the user opens one, one at a time.
 */

interface ItemElement {
  props?: { value?: unknown; trigger?: unknown; content?: unknown };
}

export function AccordionView({ items, renderNode }: { items: unknown; renderNode: (value: unknown) => React.ReactNode }) {
  const [open, setOpen] = useState("");
  const sections = (Array.isArray(items) ? (items as ItemElement[]) : []).filter((item) => item?.props?.value != null);
  if (sections.length === 0) return null;
  return (
    <KitAccordion type="single" collapsible value={open} onValueChange={setOpen}>
      {sections.map((item) => (
        <KitItem key={String(item.props!.value)} value={String(item.props!.value)}>
          <AccordionTrigger text={String(item.props!.trigger ?? "")} />
          <AccordionContent>{renderNode(item.props!.content)}</AccordionContent>
        </KitItem>
      ))}
    </KitAccordion>
  );
}

export const Accordion = defineComponent({
  name: "Accordion",
  description: "Folds details the answer does not need: Accordion([AccordionItem(id, title, [content])]). Every section starts folded; the user opens one.",
  props: z.object({ items: z.array(AccordionItem.ref) }),
  component: ({ props, renderNode }) => <AccordionView items={props.items} renderNode={renderNode} />,
});
