import { useEffect, useMemo, useState } from "react";
import { useStore } from "zustand";
import { useChat, useChatLink } from "@/engine/chatStore";
import type { Read } from "@/engine/code/calls";
import { pullChecks, pullDetail } from "@/engine/code/chat";
import { chatPulls, type ChatPull } from "@/engine/code/pulls";
import {
  pullRequestChecksRefreshIntervalMs,
  resolvePullRequestDetailChecks,
  type PullRequestChecks,
  type PullRequestDetail,
} from "@/engine/ported/pullRequestChecks";
import { shellStore } from "@/engine/roster";
import { terminalOf, useNodes } from "@/store/nodes";
import { openWeb } from "./links";
import type { PickedPull, PullsActions, PullsShown } from "./shown";

/** What was read of one pull request, kept under what was asked: an answer about another one says nothing. */
interface Held<T> {
  key: string;
  value: T;
  /** A later read that failed: `value` stays the last that worked. */
  failure?: { message: string; reason?: string };
}

/**
 * A chat's pull requests: the list from the engine's row of the chat, the one shown read in full. Its checks are read
 * again while the pane stands in a window someone can see.
 */
export function usePulls(nodeId: string): { shown: PullsShown; actions: PullsActions } {
  const chat = useChat(nodeId);
  const online = useChatLink(nodeId).state === "ready";
  const threadId = useNodes((s) => terminalOf(s.nodes[nodeId])?.engine?.threadId ?? "");
  const row = useStore(shellStore, (s) => s.shell.records[threadId]);
  const record = row ?? chat.records.thread;
  const pulls = useMemo(() => chatPulls(record), [record]);

  const [url, setUrl] = useState<string | null>(null);
  const pull = pulls.list.find((one) => one.url === url) ?? pulls.current ?? pulls.list[0] ?? null;

  const [retry, setRetry] = useState(0);
  const [detail, setDetail] = useState<Held<Read<PullRequestDetail>> | null>(null);
  const [newer, setNewer] = useState<Held<PullRequestChecks> | null>(null);
  const key = pull ? `${nodeId}\n${pull.url}` : "";

  useEffect(() => {
    if (!pull || !online) return;
    const { ref } = pull;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ticket = 0;
    // What the next wait is measured from: the checks last read.
    let known: PullRequestDetail["checks"] = [];
    const visible = () => document.visibilityState === "visible";
    const wait = () => {
      clearTimeout(timer);
      if (live && visible()) timer = setTimeout(() => void poll(), pullRequestChecksRefreshIntervalMs(known));
    };
    const poll = async () => {
      clearTimeout(timer);
      const mine = ++ticket;
      const read = await pullChecks(ref);
      // One asked later has the say, and its own wait.
      if (!live || mine !== ticket) return;
      if (read.ok && Array.isArray(read.value?.checks)) {
        known = read.value.checks;
        setNewer({ key, value: read.value });
      }
      wait();
    };
    void pullDetail(ref).then((read) => {
      if (!live) return;
      setDetail((was) => (!read.ok && was?.key === key && was.value.ok ? { key, value: was.value, failure: read } : { key, value: read }));
      // What was polled before this read is older than it.
      if (read.ok) setNewer(null);
      if (!read.ok) return void poll();
      if (ticket > 0) return;
      known = Array.isArray(read.value?.checks) ? read.value.checks : [];
      wait();
    });
    const seen = () => (visible() ? void poll() : clearTimeout(timer));
    document.addEventListener("visibilitychange", seen);
    return () => {
      live = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", seen);
    };
    // `key` names the pull request: its line may change under it without another read.
  }, [key, retry, online]);

  const held = detail?.key === key ? detail : null;
  const polled = newer?.key === key ? newer.value : null;
  const actions = useMemo<PullsActions>(
    () => ({
      pick: setUrl,
      retry: () => setRetry((n) => n + 1),
      open: openWeb,
    }),
    [],
  );

  const known = record !== undefined && record !== null;
  return {
    shown: {
      state: pulls.list.length > 0 ? "ready" : !known && !online ? "unknown" : "none",
      list: pulls.list,
      picked: pull ? pickedOf(pull, held?.value ?? null, polled, online, held?.failure) : null,
    },
    actions,
  };
}

/** The line of the chat's list, with what the reads of this pull request add to it. */
export function pickedOf(
  pull: ChatPull,
  read: Read<PullRequestDetail> | null,
  polled: PullRequestChecks | null,
  online: boolean,
  failure?: { message: string; reason?: string },
): PickedPull {
  const detail = read?.ok && Array.isArray(read.value?.checks) ? read.value : null;
  // Checks read without the pull request still stand: on what the line says of it.
  const base: PullRequestDetail | null =
    detail ?? (polled ? { title: pull.title ?? "", state: pull.state === "merged" || pull.state === "closed" ? pull.state : "open", checks: [] } : null);
  const full = resolvePullRequestDetailChecks(base, polled, true);
  // Merged stays merged whoever says it; a draft is something only the line knows.
  const state: ChatPull["state"] = !full ? pull.state : full.state === "merged" || pull.state === "merged" ? "merged" : full.state === "closed" ? "closed" : pull.state === "draft" ? "draft" : "open";
  // Not connected is said only where there is nothing to show.
  const problem = !online ? (detail ? undefined : { message: "", reason: "not-connected" }) : failure ?? (read && !read.ok ? read : !detail && read ? { message: "" } : undefined);
  return {
    url: pull.url,
    number: pull.ref.number,
    title: (detail?.title || pull.title) ?? null,
    state,
    branch: pull.branch,
    checks: full ? full.checks : null,
    line: pull.checks,
    approvals: full?.workflowApprovalsRequired ?? 0,
    ...(problem ? { problem } : {}),
  };
}
