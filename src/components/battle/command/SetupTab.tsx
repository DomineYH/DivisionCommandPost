"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ApiError, getGameApi, type AiModelOption, type AiUsage, type BattleSync, type KeyStatus, type MatchId, type MatchKind, type Side, type SideCommandSetup } from "@/api";
import { CommandSetup, defaultCommand, toSetup, type CommandForm } from "@/components/army/CommandSetup";
import { allowedModes } from "@/components/battle/command/rules";
import type { SetupBox } from "@/components/battle/command/setupBox";
import { features } from "@/components/features";
import { Button } from "@/components/ui/Button";
import { ko } from "@/messages/ko";
import styles from "../battle.module.css";

const t = ko.battle.window;
const num = (n: number) => n.toLocaleString("ko-KR");

type Current = { setup: SideCommandSetup; usage: AiUsage | null };

// 지휘 방식 탭: 내 진영(연습전은 두 진영 모두 내 것). 대전 상대의 지휘 방식은 보이지 않는다
export function SetupTab({ sync, models, setups }: { sync: BattleSync; models: AiModelOption[]; setups: SetupBox }) {
  const [keys, setKeys] = useState<KeyStatus[] | null>(null);
  const [theirs, setTheirs] = useState<Current | null>(null);
  const practice = sync.kind === "practice";
  const other: Side = sync.mySide === "attacker" ? "defender" : "attacker";

  useEffect(() => {
    if (features.keys) getGameApi().keyStatus().then(setKeys, () => {});
  }, []);

  // 연습전의 다른 진영은 as로 따로 읽는다: 전투 화면의 sync는 한 진영 것이다
  useEffect(() => {
    if (!practice) return;
    let live = true;
    getGameApi()
      .sync(sync.matchId, { as: other })
      .then((s) => live && s.phase === "battle" && setTheirs(s.command), () => {});
    return () => {
      live = false;
    };
  }, [practice, sync.matchId, other, sync.rev]);

  const form = (side: Side, current: Current, label: string) => (
    <SideForm key={side} setups={setups} kind={sync.kind} matchId={sync.matchId} as={practice ? side : undefined} current={current} models={models} keys={keys} label={label} />
  );
  return (
    <>
      {form(sync.mySide, sync.command, practice ? t.sides[sync.mySide] : t.mySide(t.sides[sync.mySide]))}
      {practice ? theirs && form(other, theirs, t.sides[other]) : <p className={styles.dim}>{sync.kind === "solo" ? t.opponentBuiltin : t.opponentHidden}</p>}
    </>
  );
}

const toForm = (setup: SideCommandSetup, models: AiModelOption[], kind: MatchKind): CommandForm =>
  setup.mode === "external" ? { ...setup } : { ...defaultCommand(models, kind), mode: setup.mode };

type Out = { setup: string; state: "sending" | "pending"; ms?: number };

type FormProps = { setups: SetupBox; kind: MatchKind; matchId: MatchId; as?: Side; current: Current; models: AiModelOption[]; keys: KeyStatus[] | null; label: string };

// 초안은 적용 전까지 이 폼만 갖는다. 적용은 control(setup) → 서버가 L초 뒤 반영.
// 응답 못 받은 적용의 id는 전투 화면의 setups가 가져, 탭을 바꾸거나 창을 닫았다 열어 같은 초안을 다시 적용해도 같은 id다(정확히 한 번)
function SideForm({ setups, kind, matchId, as, current, models, keys, label }: FormProps) {
  const rules = allowedModes(kind);
  const editable = Object.values(rules).some((r) => r.ok);
  const [draft, setDraft] = useState(() => toForm(current.setup, models, kind));
  const [out, setOut] = useState<Out | null>(null);
  const [error, setError] = useState<string | null>(null);
  const want = toSetup(draft), wantKey = JSON.stringify(want), now = JSON.stringify(current.setup);
  const waiting = out?.state === "pending" && out.setup !== now;
  const rule = rules[draft.mode];
  const key = keys?.find((k) => k.provider === draft.provider);
  const cur = current.setup;

  const apply = async () => {
    setOut({ setup: wantKey, state: "sending" });
    setError(null);
    try {
      const ack = await setups.apply((req) => getGameApi().control(matchId, req), want, as);
      if (ack.accepted) return setOut({ setup: wantKey, state: "pending", ms: ack.appliesInMs });
      setOut(null);
      setError(ko.battle.reject[ack.reason]);
    } catch (e) {
      const known = e instanceof ApiError && (e.code === "key_missing" || e.code === "external_ai_not_allowed") ? e.code : null;
      setOut(null);
      setError(known ? t.errors[known] : t.sendFailed);
    }
  };

  return (
    <form
      aria-label={label}
      className={styles.sideForm}
      onSubmit={(e) => {
        e.preventDefault();
        void apply();
      }}
    >
      <h3>{label}</h3>
      <fieldset disabled={!editable} className={styles.bare}>
        <CommandSetup
          kind={kind}
          models={models}
          value={draft}
          onChange={(v) => {
            setDraft(v);
            setError(null);
          }}
        />
      </fieldset>
      {!rule.ok && <p className={styles.note}>{rule.reason}</p>}
      {draft.mode === "external" && (
        <>
          {key && (
            <p>
              {t.key(ko.leaderboard.providers[key.provider])}: {key.registered ? t.keyRegistered(key.registeredAt?.slice(0, 10) ?? "") : t.keyMissing}
              {!key.registered && (
                <>
                  {" "}
                  <Link href="/settings">{t.toSettings}</Link>
                </>
              )}
            </p>
          )}
          <p className={styles.dim}>{t.fallbackNote}</p>
          <p className={styles.dim}>{t.visibleOnly}</p>
        </>
      )}
      {cur.mode === "external" && current.usage && <p>{t.usage(current.usage.calls, cur.callCap, num(current.usage.tokens), num(cur.tokenCap))}</p>}
      {editable && (
        <div className={styles.row}>
          <Button type="submit" variant="primary" disabled={!rule.ok || wantKey === now || out?.state === "sending" || waiting}>
            {t.apply}
          </Button>
          <span role="status">{waiting && t.applying(Math.ceil((out.ms ?? 0) / 1000))}</span>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
