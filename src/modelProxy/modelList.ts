/**
 * The models a picker lists, in the parts every one of them draws (`@/chat/ModelMenu`, and the Chat view's page over
 * `@/chat/client/models`): the current family, the others the person's model proxy serves, and Claude's older ones, which the
 * chat engine can run (`@/agents/engineModels`). With the proxy on there are none of those: only what it lists can start.
 */
import { useMemo } from "react";
import { listedAs, runsLabel, useEngineModels, type EngineModel } from "@/agents/engineModels";
import { MODEL_CHOICES, modelLabel } from "@/mission/router";
import { claudeChoices, useClaudeChoices, useProxyModels, type ClaudeChoice, type ProxyList } from "./models";

export type { ClaudeChoice };
export interface ModelList {
  /** Before them, what something runs on already that no part has. */
  own: readonly ClaudeChoice[];
  proxy: readonly ClaudeChoice[];
  older: readonly ClaudeChoice[];
}

/** From how many models on the current ones and the proxy's have a search over them. */
export const SEARCH_FROM = 9;

const isOwn = ({ model }: ClaudeChoice) => MODEL_CHOICES.some((choice) => choice.model === model);

/** `held`: what runs, and what ran when the picker was first drawn, to which there is a way back; an alias is the row of what it runs. */
export function modelList(list: ProxyList, engine: readonly EngineModel[], held: readonly (string | null | undefined)[] = []): ModelList {
  const offered = claudeChoices(list);
  const proxy = offered.filter((choice) => !isOwn(choice));
  const older = list.state === "ready" ? [] : engine.map(({ model }) => ({ model, modelLabel: modelLabel(model) })).filter((choice) => !isOwn(choice));
  const listed = new Set([...offered, ...older].map(({ model }) => model));
  const besides = [...new Set(held.map((model) => model && listedAs(model)))].flatMap((model) => (model && !listed.has(model) ? [{ model, modelLabel: runsLabel(model) }] : []));
  return { own: [...besides, ...offered.filter(isOwn)], proxy, older };
}

export function useModelList(...held: (string | null | undefined)[]): ModelList {
  // Asks again for a proxy's list that could not be read.
  useClaudeChoices();
  const list = useProxyModels((state) => state.list);
  const engine = useEngineModels((state) => state.models);
  const key = held.join("\n");
  return useMemo(() => modelList(list, engine, key.split("\n")), [list, engine, key]);
}

/** The rows `query` finds, by a model's name or its id; all of them for none. */
export function matchingModels(list: ModelList, query: string): ModelList {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return list;
  const has = ({ model, modelLabel: label }: ClaudeChoice) => `${label}\n${model}`.toLowerCase().includes(wanted);
  return { own: list.own.filter(has), proxy: list.proxy.filter(has), older: list.older.filter(has) };
}
