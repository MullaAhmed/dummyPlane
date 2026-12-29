import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AGENTS } from "@/agents/catalog";
import { sendChat, wholeChat } from "@/engine/chatSession";
import { useChat, useChatLink } from "@/engine/chatStore";
import type { Read } from "@/engine/code/calls";
import type { Changes } from "@/engine/code/changes";
import { turnsOf } from "@/engine/code/changes";
import { allChangesOfChat, turnChangesOfChat } from "@/engine/code/chat";
import { commentsMessage } from "@/engine/code/comments";
import { setChatSetting, useChatSetting } from "@/settings/chatSettings";
import { terminalOf, useNodes } from "@/store/nodes";
import { besideStore, useBeside } from "../besideStore";
import { changesStore, dropComments, keepComment, NO_COMMENTS, removeComment, useChangesStore } from "./changesStore";
import type { ChangesActions, ChangesShown } from "./shown";
import { filesOf, goneOf, groupsOf, scopeOf, truncatedOf } from "./view";

interface Answer {
  scope: string;
  result: Read<Changes>;
  /** A later read of the same scope that failed: `result` stays the last that worked. */
  failure?: { message: string; reason?: string };
}

/**
 * The changes of a chat read from the engine: again when a turn ends, when asked, and when the engine is back; never
 * while a comment is written. What was read stays on screen whatever becomes of a later read.
 */
export function useChanges(nodeId: string): { shown: ChangesShown; actions: ChangesActions } {
  const chat = useChat(nodeId);
  const online = useChatLink(nodeId).state === "ready";
  // All of its turns count here: a long chat that was read in part is read whole first.
  const partly = chat.more === true;
  useEffect(() => {
    if (partly && online) wholeChat(nodeId);
  }, [nodeId, partly, online]);
  const payload = useNodes((s) => terminalOf(s.nodes[nodeId]));
  const asked = useBeside((s) => s.turn);
  // Settings > Chat > "Hide spaces", one with the Chat view's (`@/settings/chatSettings`).
  const hideSpaces = useChatSetting("diffIgnoreWhitespace");
  const comments = useChangesStore((s) => s.comments[nodeId] ?? NO_COMMENTS);

  const turns = useMemo(() => turnsOf(chat), [chat]);
  const changed = useMemo(() => turns.filter((one) => one.fileCount > 0), [turns]);
  // A turn a rewind took away, or one with nothing changed: all of it then.
  const turn = asked !== null && changed.some((one) => one.turn === asked) ? asked : null;
  const scope = scopeOf(turn, hideSpaces);
  const last = turns.at(-1)?.turn ?? 0;
  const none = turns.length === 0;
  const noRepo = !none && turns.every((one) => one.status === "missing");

  const [refresh, setRefresh] = useState(0);
  const [writing, setWriting] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  // What was asked last, and the ticket of its answer: an older one that comes late says nothing.
  const want = `${nodeId}\n${scope}\n${last}\n${refresh}`;
  const wanted = useRef("");
  const ticket = useRef(0);
  useEffect(() => {
    // Not connected, nothing is read; once back, the same is asked again, for what ended meanwhile.
    if (!online) wanted.current = "";
    if (!online || partly || writing || none || noRepo || wanted.current === want) return;
    wanted.current = want;
    const mine = ++ticket.current;
    const read = turn === null ? allChangesOfChat(nodeId, hideSpaces) : turnChangesOfChat(nodeId, turn, hideSpaces);
    void read.then((result) => {
      if (ticket.current !== mine) return;
      setAnswer((was) => (!result.ok && was?.scope === scope && was.result.ok ? { scope, result: was.result, failure: result } : { scope, result }));
    });
  }, [want, online, partly, writing, none, noRepo, nodeId, turn, hideSpaces, scope]);

  const held = answer?.scope === scope ? answer : null;
  const current = held?.result ?? null;
  const changes = current?.ok ? current.value : null;
  const groups = useMemo(() => (changes ? groupsOf(changes) : []), [changes]);
  const gone = useMemo(() => (changes ? goneOf(comments, filesOf(groups), scope) : new Set<string>()), [changes, comments, groups, scope]);

  const [sending, setSending] = useState(false);
  const [notSent, setNotSent] = useState(false);
  const send = useCallback(async () => {
    const list = changesStore.getState().comments[nodeId] ?? NO_COMMENTS;
    if (list.length === 0) return;
    setSending(true);
    setNotSent(false);
    // False, not a throw, when it did not arrive: the chat took the message back, so the comments stay here alone.
    const arrived = await sendChat(nodeId, commentsMessage(list.map((kept) => kept.comment))).catch(() => false);
    if (arrived) dropComments(nodeId, new Set(list.map((kept) => kept.comment.id)));
    else setNotSent(true);
    setSending(false);
  }, [nodeId]);

  const actions = useMemo<ChangesActions>(
    () => ({
      pickTurn: (next) => besideStore.setState({ turn: next }),
      setHideSpaces: (hide) => setChatSetting("diffIgnoreWhitespace", hide),
      refresh: () => setRefresh((n) => n + 1),
      setWriting,
      keep: (fileId, comment) => keepComment(nodeId, { comment, fileId, scope }),
      remove: (id) => removeComment(nodeId, id),
      send: () => void send(),
    }),
    [nodeId, scope, send],
  );

  const spacesOnly = hideSpaces && groups.length === 0 && changed.some((one) => turn === null || one.turn === turn);
  const disconnected = { message: "", reason: "not-connected" };
  const problem = current?.ok ? (online ? held?.failure : undefined) : current ? (online ? current : disconnected) : online ? undefined : disconnected;
  const state: ChangesShown["state"] = none ? "noTurns" : noRepo ? "noRepo" : current?.ok ? "ready" : problem ? "failed" : "reading";
  return {
    shown: {
      name: payload?.name || (payload ? AGENTS[payload.agent].label : ""),
      turns: changed.map((one) => one.turn).reverse(),
      turn,
      hideSpaces,
      state,
      ...(problem ? { problem } : {}),
      groups,
      truncated: changes !== null && truncatedOf(changes),
      spacesOnly,
      scope,
      comments,
      gone,
      sending,
      notSent,
    },
    actions,
  };
}
