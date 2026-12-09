import { defineComponent, useIsStreaming } from "@openuidev/react-lang";
import { openuiLibrary } from "@openuidev/react-ui/genui-lib";
import { Button as KitButton } from "@openuidev/react-ui/Button";
import { Check } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { useMessages } from "@/i18n";
import { GreyedHint } from "@/shell/GreyedHint";
import { openLink, useOutputActions } from "../../actions";
import { openuiMessages } from "../../messages";

/**
 * `Button(label, action?, variant?, type?, size?)`, the kit's own signature and
 * look (card B4 of the output-nodes plan), with the two actions dummyPlane
 * lets through and a sent state:
 *
 * - `@ToAssistant("…")` types its message into the agent's terminal, on the
 *   click only (`OutputActions.send`). Once sent the button reads "Sent ✓" and
 *   stays disabled for the output's life, so a second click cannot send it
 *   twice. A send the app refuses (the agent is not running: it says so in a
 *   toast) leaves the button as it was. With no agent to listen it is disabled,
 *   and says why.
 * - `@OpenUrl("https://…")` opens the browser, http(s) only.
 *
 * It reads its own action plan (`{ steps: [{ type: "continue_conversation",
 * message } | { type: "open_url", url }] }`), so it does not go through the
 * Renderer's `onAction`: the kit's IconButton and ListItem still do, and
 * `KitView` answers them with the same two steps.
 */

interface Plan {
  steps?: { type?: string; message?: unknown; url?: unknown }[];
}

/** What a plan asks: the message to type, the address to open. */
export function planOf(action: unknown): { message: string; url: string } {
  const steps = (action as Plan | null | undefined)?.steps ?? [];
  const message = steps.find((step) => step.type === "continue_conversation" && typeof step.message === "string")?.message;
  const url = steps.find((step) => step.type === "open_url" && typeof step.url === "string")?.url;
  return { message: typeof message === "string" ? message.trim() : "", url: typeof url === "string" ? url : "" };
}

/**
 * The buttons already sent, by output and button: a re-render, even a remount, does not offer them again, nor does the same output
 * drawn twice (the node and its enlarged dialog): every button of it reads Sent at once. A few hundred outputs at most are kept.
 */
const SENT = new Map<string, Set<string>>();
const wasSent = (scope: string | undefined, key: string) => (scope ? SENT.get(scope)?.has(key) === true : false);
function markSent(scope: string | undefined, key: string) {
  if (!scope) return;
  const keys = SENT.get(scope) ?? new Set<string>();
  keys.add(key);
  SENT.delete(scope);
  SENT.set(scope, keys);
  if (SENT.size > 300) SENT.delete(SENT.keys().next().value as string);
  listeners.forEach((listener) => listener());
}
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export interface ButtonViewProps {
  label: string;
  action?: unknown;
  variant?: "primary" | "secondary" | "tertiary";
  type?: "normal" | "destructive";
  size?: "extra-small" | "small" | "medium" | "large";
}

export function ButtonView({ label, action, variant, type, size }: ButtonViewProps) {
  const t = useMessages(openuiMessages);
  const { send, scope } = useOutputActions();
  const streaming = useIsStreaming();
  const { message, url } = planOf(action);
  const key = `${label}\u0000${message || url}`;
  // With no scope (an output drawn outside a node) only this button knows; with one, every copy of the output does.
  const [sent, setSent] = useState(false);
  const done = useSyncExternalStore(subscribe, () => wasSent(scope, key)) || sent;
  const noAgent = Boolean(message) && !send;
  const click = () => {
    if (url) openLink(url);
    if (message && send && send(message, label) !== false) {
      markSent(scope, key);
      setSent(true);
    }
  };
  // The same wrapper before and after the click: the button is not replaced under the pointer.
  const hint = done ? t.sent(label) : noAgent ? t.noAgent : message ? message : undefined;
  return (
    <GreyedHint label={hint} className="flex w-fit max-w-full">
      <KitButton
        variant={variant ?? "primary"}
        size={size ?? "medium"}
        buttonType={type}
        disabled={streaming || noAgent || done || (!message && !url)}
        aria-label={done ? t.sent(label) : undefined}
        iconLeft={done ? <Check aria-hidden /> : undefined}
        onClick={click}
      >
        {done ? t.buttonSent : label}
      </KitButton>
    </GreyedHint>
  );
}

export const Button = defineComponent({
  name: "Button",
  description: 'A button: Button("Fix them", @ToAssistant("Fix the failing tests"), "secondary") types the message into your terminal when the user clicks, as if they had sent it; Button("CI run", @OpenUrl("https://ci.example.com/1"), "tertiary") opens an http(s) link. For a follow-up the user may want. After a click it reads "Sent ✓".',
  props: openuiLibrary.components.Button.props,
  component: ({ props }) => <ButtonView label={props.label as string} action={props.action} variant={props.variant as ButtonViewProps["variant"]} type={props.type as ButtonViewProps["type"]} size={props.size as ButtonViewProps["size"]} />,
});
