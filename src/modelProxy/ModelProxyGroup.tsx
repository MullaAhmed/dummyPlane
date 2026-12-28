import { useEffect, useId, useState, type FormEvent } from "react";
import { CircleCheck, OctagonAlert } from "lucide-react";
import { toast } from "sonner";
import { AGENTS } from "@/agents/catalog";
import { isAvailable, useAgents } from "@/agents/agentsStore";
import { useModelRouter } from "@/app/modelRouterSetting";
import { confirmAction } from "@/components/confirm";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMessages } from "@/i18n";
import { modelProxyTest, type ModelProxy, type Speaks, type Tried } from "@/ipc/modelProxy";
import type { AgentId } from "@/ipc/pty";
import { errorText } from "@/lib/format";
import { modelLabel } from "@/mission/router";
import { MoreAbout } from "@/settings/MoreAbout";
import { ButtonRow, GroupBlock, SETTING_HINT, SettingRow, SettingsGroup, ToggleRow } from "@/settings/parts";
import { shellMessages } from "@/shell/messages";
import { modelProxyMessages } from "./messages";
import { useProxyModels } from "./models";
import { levelsMissing } from "./startModel";
import { forgetModelProxy, loadModelProxy, modelProxyStore, readProxyModels, saveModelProxy, turnModelProxy, useModelProxy } from "./store";

const WAYS: readonly Speaks[] = ["anthropic", "openai", "both"];
/** The tools each way of talking serves (Rust `model_proxy::served`). */
const SERVES: Record<Speaks, readonly AgentId[]> = { anthropic: ["claude", "opencode"], openai: ["codex"], both: ["claude", "opencode", "codex"] };
const FIELD = "w-80 max-w-full font-mono text-xs";

/** Settings › Agents › Model proxy: one address and one key every agent calls models through. */
export function ModelProxyGroup() {
  const t = useMessages(modelProxyMessages);
  const proxy = useModelProxy((state) => state.proxy);
  useEffect(() => {
    void loadModelProxy();
    // The proxy may list others since the app started.
    if (modelProxyStore.getState().proxy?.on) readProxyModels();
  }, []);
  if (!proxy) return null;
  if (!proxy.supported)
    return (
      <SettingsGroup label={t.group} data-model-proxy="">
        <GroupBlock>
          <p className={SETTING_HINT}>{t.windowsOnly}</p>
        </GroupBlock>
      </SettingsGroup>
    );
  // What is kept fills the fields: they start again from it once it is saved or forgotten.
  return <Form key={`${proxy.url}|${proxy.speaks}|${proxy.keySet}`} proxy={proxy} />;
}

/** While it is on: how many models it lists, or why none, and the levels whose model it does not have. */
function Lists() {
  const t = useMessages(modelProxyMessages);
  const names = useMessages(shellMessages).modelLevels.levels;
  const list = useProxyModels((state) => state.list);
  const ladders = useModelRouter((state) => state.levels);
  if (list.state === "error")
    return (
      <GroupBlock>
        <InlineProblem place="row" title={t.listFailed} next={t.listFailedNext} error={list.message} action={{ label: t.readAgain, onClick: readProxyModels }} />
      </GroupBlock>
    );
  if (list.state !== "ready") return null;
  const missing = levelsMissing(ladders, list);
  return (
    <GroupBlock className="flex flex-col gap-2">
      <p data-proxy-lists="" className={SETTING_HINT}>
        {t.lists(list.names.length, AGENTS.claude.label)}
      </p>
      {missing.length > 0 && (
        <div data-proxy-missing="">
          <InlineProblem place="row" tone="warning" title={t.missing([...new Set(missing.map(({ model }) => modelLabel(model)))])} next={t.missingNext(missing.map(({ level }) => names[level]), AGENTS.claude.label)} />
        </div>
      )}
    </GroupBlock>
  );
}

function Form({ proxy }: { proxy: ModelProxy }) {
  const t = useMessages(modelProxyMessages);
  const agents = useAgents((state) => state.agents);
  const [url, setUrl] = useState(proxy.url);
  const [key, setKey] = useState("");
  const [speaks, setSpeaks] = useState<Speaks>(proxy.speaks);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);
  const [tried, setTried] = useState<Tried[] | "testing" | null>(null);
  const form = useId();
  const wrongId = useId();
  const changed = url.trim() !== proxy.url || key !== "" || speaks !== proxy.speaks;

  /** One change at a time. What Rust says of a refusal is written for the person, and never holds the key. */
  const change = async (run: () => Promise<unknown>) => {
    if (busy) return false;
    setBusy(true);
    setWrong(null);
    try {
      await run();
      return true;
    } catch (error) {
      setWrong(errorText(error));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setTried(null);
    if (await change(() => saveModelProxy(url, key || null, speaks))) {
      setKey("");
      toast.success(t.saved);
    }
  };
  const test = async () => {
    setTried("testing");
    if (!(await change(async () => setTried(await modelProxyTest())))) setTried(null);
    readProxyModels();
  };
  const forget = async () => {
    if (!(await confirmAction({ title: t.forgetTitle, description: t.forgetText, confirm: t.forgetYes, cancel: t.forgetNo, destructive: true }))) return;
    if (await change(forgetModelProxy)) toast.success(t.forgotten);
  };

  const left = proxy.on ? proxy.notServed.filter(({ agent }) => isAvailable(agents, agent)) : [];
  return (
    <SettingsGroup label={t.group} data-model-proxy="">
      <ToggleRow
        data-setting="model-proxy"
        label={t.toggle}
        hint={<MoreAbout line={proxy.keySet ? t.hint : `${t.hint}. ${t.first}`} more={t.more} paragraphs={t.about} />}
        checked={proxy.on}
        disabled={busy || (!proxy.keySet && !proxy.on)}
        onCheckedChange={(on) => void change(() => turnModelProxy(on))}
      />
      {proxy.fault && (
        <GroupBlock>
          <InlineProblem place="row" title={proxy.fault} />
        </GroupBlock>
      )}
      {proxy.on && !proxy.fault && <Lists />}
      {left.length > 0 && (
        <GroupBlock>
          <div data-proxy-not-served="" className={SETTING_HINT}>
            <p>{t.notServed}</p>
            <ul className="mt-1 flex flex-col gap-1">
              {left.map(({ agent, why }) => {
                const { Icon } = AGENTS[agent];
                return (
                  <li key={agent} className="flex items-start gap-2">
                    <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
                    {why}
                  </li>
                );
              })}
            </ul>
          </div>
        </GroupBlock>
      )}
      <form id={form} onSubmit={(event) => void save(event)} className="contents">
        <SettingRow
          label={t.url}
          hint={t.urlHint}
          control={({ id }) => <Input id={id} value={url} onChange={(event) => setUrl(event.target.value)} placeholder={t.urlExample} spellCheck={false} autoComplete="off" aria-invalid={wrong !== null || undefined} aria-describedby={wrong ? wrongId : undefined} className={FIELD} />}
        />
        <SettingRow
          label={t.key}
          control={({ id }) => (
            // Never filled from what is kept: the page is not given it. "new-password": no password manager offers one.
            <Input id={id} type="password" value={key} onChange={(event) => setKey(event.target.value)} placeholder={proxy.keySet ? t.keySet : t.keyNew} spellCheck={false} autoComplete="new-password" className={FIELD} />
          )}
        />
        <SettingRow
          label={t.speaks}
          hint={t.waysHint(SERVES[speaks].map((agent) => AGENTS[agent].label))}
          labels={false}
          control={({ describedBy }) => (
            <ToggleGroup type="single" variant="choice" size="xs" aria-label={t.speaks} aria-describedby={describedBy} value={speaks} onValueChange={(next) => next && setSpeaks(next as Speaks)}>
              {WAYS.map((way) => (
                <ToggleGroupItem key={way} value={way}>
                  {t.ways[way]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}
        />
        <ButtonRow>
          <Button type="submit" size="sm" disabled={busy || !changed}>
            {t.save}
          </Button>
          {/* What is tried is what is kept: with a change not saved yet, there is nothing true to say. */}
          <Button type="button" variant="outline" size="sm" disabled={busy || changed || !proxy.keySet} onClick={() => void test()}>
            {tried === "testing" ? t.testing : t.test}
          </Button>
          {proxy.keySet && (
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void forget()}>
              {t.forget}
            </Button>
          )}
        </ButtonRow>
      </form>
      {(wrong || Array.isArray(tried)) && (
        <GroupBlock className="flex flex-col gap-1">
          {wrong && (
            <p id={wrongId} role="alert" className="flex items-start gap-1.5 text-(length:--text-ui) leading-5 text-pretty text-dp-danger">
              <OctagonAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {wrong}
            </p>
          )}
          {Array.isArray(tried) && (
            <ul role="status" className="flex flex-col gap-1">
              {tried.map((one) => {
                const Icon = one.went === "works" ? CircleCheck : OctagonAlert;
                return (
                  <li key={one.speaks} data-went={one.went} className="flex items-start gap-1.5 text-(length:--text-ui) leading-5 text-pretty text-dp-text">
                    <Icon aria-hidden className={`mt-0.5 size-4 shrink-0 ${one.went === "works" ? "text-dp-ok" : "text-dp-danger"}`} />
                    {t.went(one)}
                  </li>
                );
              })}
            </ul>
          )}
        </GroupBlock>
      )}
    </SettingsGroup>
  );
}
