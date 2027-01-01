import type { AiModelOption, Effort, MatchKind, Provider, SideCommandSetup } from "@/api";
import { features } from "@/components/features";
import { Select } from "@/components/ui/Select";
import { TextInput } from "@/components/ui/TextInput";
import { ko } from "@/messages/ko";
import styles from "./army.module.css";

const t = ko.army.command;
const MODES = ["manual", "builtin", "external"] as const;

export type CommandForm = {
  mode: (typeof MODES)[number];
  provider: Provider;
  model: string;
  effort: Effort;
  intervalMin: 15 | 30 | 60;
  callCap: number; // 입력을 비운 동안은 NaN(빈 칸으로 보인다). required·min이 제출을 막는다
  tokenCap: number;
};

const fit = (option: AiModelOption | undefined, effort: Effort) => (!option || option.efforts.includes(effort) ? effort : option.efforts[0]);

// 순위전은 외부 AI 불가(AI-8). 리그전·연습전은 AI 대 AI라 외부 AI만(AA-1·AA-2)
const AI_ONLY: MatchKind[] = ["league", "practice"];
const allowed = (kind: MatchKind, mode: CommandForm["mode"]) =>
  kind === "ranked" ? mode !== "external" : !AI_ONLY.includes(kind) || mode === "external";

// 호출 상한 72회는 리그전 구간 30분으로 한 판(게임 36시간)을 채우는 횟수다 (#16)
export function defaultCommand(models: AiModelOption[], kind?: MatchKind): CommandForm {
  const first = models[0];
  return {
    mode: kind && AI_ONLY.includes(kind) ? "external" : "manual",
    provider: first?.provider ?? "anthropic",
    model: first?.model ?? "",
    effort: fit(first, "medium"),
    intervalMin: 30,
    callCap: 72,
    tokenCap: 400_000,
  };
}

export function toSetup({ mode, ...ai }: CommandForm): SideCommandSetup {
  return mode === "external" ? { mode, ...ai } : { mode };
}

// 리그전은 구간 30분 고정 (#16)
export function CommandSetup({ kind, models, value, onChange }: { kind: MatchKind; models: AiModelOption[]; value: CommandForm; onChange: (v: CommandForm) => void }) {
  const providers = [...new Set(models.map((m) => m.provider))];
  const ofProvider = models.filter((m) => m.provider === value.provider);
  const option = ofProvider.find((m) => m.model === value.model);
  const pick = (model: AiModelOption | undefined) =>
    model && onChange({ ...value, provider: model.provider, model: model.model, effort: fit(model, value.effort) });

  return (
    <>
      <fieldset className={styles.choices}>
        <legend>{t.mode}</legend>
        {MODES.map((mode) => (
          <label key={mode} className={styles.choice}>
            <input
              type="radio"
              name="command-mode"
              checked={value.mode === mode}
              disabled={!allowed(kind, mode) || !features.modes.includes(mode)}
              onChange={() => onChange({ ...value, mode })}
            />
            {t.modes[mode]}
            {!features.modes.includes(mode) && ` · ${ko.ui.soon}`}
          </label>
        ))}
      </fieldset>
      {kind === "ranked" && <p className={styles.note}>{t.rankedNoExternal}</p>}
      {AI_ONLY.includes(kind) && <p className={styles.note}>{t.aiOnly}</p>}
      {value.mode === "external" && (
        <div className={styles.fields}>
          <Select label={t.provider} value={value.provider} onChange={(e) => pick(models.find((m) => m.provider === e.target.value))}>
            {providers.map((p) => (
              <option key={p} value={p}>
                {ko.leaderboard.providers[p]}
              </option>
            ))}
          </Select>
          <Select label={t.model} value={value.model} onChange={(e) => pick(ofProvider.find((m) => m.model === e.target.value))}>
            {ofProvider.map((m) => (
              <option key={m.model} value={m.model}>
                {m.label}
              </option>
            ))}
          </Select>
          <Select label={t.effort} value={value.effort} onChange={(e) => onChange({ ...value, effort: e.target.value as Effort })}>
            {option?.efforts.map((e) => (
              <option key={e} value={e}>
                {ko.leaderboard.efforts[e]}
              </option>
            ))}
          </Select>
          <Select
            label={kind === "league" ? `${t.interval} · ${t.leagueInterval}` : t.interval}
            value={value.intervalMin}
            disabled={kind === "league"}
            onChange={(e) => onChange({ ...value, intervalMin: Number(e.target.value) as CommandForm["intervalMin"] })}
          >
            {(kind === "league" ? [30] : [15, 30, 60]).map((min) => (
              <option key={min} value={min}>
                {t.intervalOption(min)}
              </option>
            ))}
          </Select>
          <TextInput
            label={t.callCap}
            type="number"
            min={1}
            step={1}
            required
            value={Number.isNaN(value.callCap) ? "" : value.callCap}
            onChange={(e) => onChange({ ...value, callCap: e.target.valueAsNumber })}
          />
          <TextInput
            label={t.tokenCap}
            type="number"
            min={1}
            step={1}
            required
            value={Number.isNaN(value.tokenCap) ? "" : value.tokenCap}
            onChange={(e) => onChange({ ...value, tokenCap: e.target.valueAsNumber })}
          />
        </div>
      )}
    </>
  );
}
