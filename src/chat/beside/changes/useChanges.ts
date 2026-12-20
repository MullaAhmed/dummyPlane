import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AGENTS } from "@/agents/catalog";
import { sendChat } from "@/engine/chatSession";
import { useChat, useChatLink } from "@/engine/chatStore";
import type { Read } from "@/engine/code/calls";
import type { Changes } from "@/engine/code/changes";
import { turnsOf } from "@/engine/code/changes";
import { allChangesOfChat, turnChangesOfChat } from "@/engine/code/chat";
import { commentsMessage } from "@/engine/code/comments";
import { terminalOf, useNodes } from "@/store/nodes";
import { besideStore, useBeside } from "../besideStore";
import { changesStore, dropComments, keepComment, NO_COMMENTS, removeComment, useChangesStore } from "./changesStore";
import type { ChangesActions, ChangesShown } from "./shown";
import { filesOf, goneOf, groupsOf, scopeOf, truncatedOf } from "./view";

interface Answer {
  scope: string;
  result: Read<Changes>;
}

/** The changes of a chat read from the engine: again when a turn ends, when asked, and never while a comment is written. */
export function useChanges(nodeId: string): { shown: ChangesShown; actions: ChangesActions } {
  const chat = useChat(nodeId);
  const online = useChatLink(nodeId).state === "ready";
  const payload = useNodes((s) => terminalOf(s.nodes[nodeId]));
  const asked = useBeside((s) => s.turn);
  const hideSpaces = useChangesStore((s) => s.hideSpaces);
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
  const want = `${nodeId}\n${scope}\n${last}\n${refresh}\n${online}`;
  const wanted = useRef("");
  const ticket = useRef(0);
  useEffect(() => {
    if (writing || none || noRepo || wanted.current === want) return;
    wanted.current = want;
    const mine = ++ticket.current;
    const read = turn === null ? allChangesOfChat(nodeId, hideSpaces) : turnChangesOfChat(nodeId, turn, hideSpaces);
    void read.then((result) => {
      if (ticket.current === mine) setAnswer({ scope, result });
    });
  }, [want, writing, none, noRepo, nodeId, turn, hideSpaces, scope]);

  const current = answer?.scope === scope ? answer.result : null;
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
      setHideSpaces: (hide) => changesStore.setState({ hideSpaces: hide }),
      refresh: () => setRefresh((n) => n + 1),
      setWriting,
      keep: (fileId, comment) => keepComment(nodeId, { comment, fileId, scope }),
      remove: (id) => removeComment(nodeId, id),
      send: () => void send(),
    }),
    [nodeId, scope, send],
  );

  const spacesOnly = hideSpaces && groups.length === 0 && changed.some((one) => turn === null || one.turn === turn);
  const state: ChangesShown["state"] = none ? "noTurns" : noRepo ? "noRepo" : !current ? "reading" : current.ok ? "ready" : "failed";
  return {
    shown: {
      name: payload?.name || (payload ? AGENTS[payload.agent].label : ""),
      turns: changed.map((one) => one.turn).reverse(),
      turn,
      hideSpaces,
      state,
      ...(current && !current.ok ? { problem: current } : {}),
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
