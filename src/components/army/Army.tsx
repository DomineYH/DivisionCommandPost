"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { ApiError, getGameApi, type AiModelOption, type Catalog, type FactionId, type GameApi, type MatchId, type MatchKind, type Provider, type Side, type VoidReason } from "@/api";
import { CommandSetup, defaultCommand, toSetup, type CommandForm } from "@/components/army/CommandSetup";
import { bonusText, FactionPicker, UnitTable } from "@/components/army/Purchase";
import { SavedLoadouts } from "@/components/army/SavedLoadouts";
import { problem, spent, toCounts, toLines, type Counts } from "@/components/army/budget";
import { armyError } from "@/components/army/rules";
import { LoadoutBar, VoidNotice } from "@/components/deploy/LoadoutBar";
import { sendThenRead, voidReason } from "@/components/deploy/deploy";
import { ResumedToast } from "@/components/lobby/ResumedToast";
import { thenIfStillHere } from "@/components/lobby/rules";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { ko } from "@/messages/ko";
import styles from "./army.module.css";

const t = ko.army;

// 크레딧은 서버가 진영마다 준 값 그대로 쓴다: 공격측 1.3배와 진영 보정은 이미 들어 있다
type Slot = { kind: MatchKind; side: Side; credits: Record<FactionId, number>; remainingMs: number | null; at: number; as?: Side };

// 아직 내지 않은 내 진영 하나. 연습전은 한 사용자가 양 진영을 차례로 편성한다. 없으면 done, 무효로 끝났으면 그 까닭
async function openSlot(api: GameApi, matchId: MatchId): Promise<Slot | "done" | VoidReason> {
  let s = await api.sync(matchId);
  if (s.kind === "practice" && s.phase === "loadout" && s.submitted)
    s = await api.sync(matchId, { as: s.mySide === "attacker" ? "defender" : "attacker" });
  if (s.phase !== "loadout" || s.submitted) return voidReason(s) ?? "done";
  return { kind: s.kind, side: s.mySide, credits: s.credits, remainingMs: s.remainingMs, at: Date.now(), as: s.kind === "practice" ? s.mySide : undefined };
}

export function Army() {
  const matchId = useSearchParams().get("match");
  if (!matchId)
    return (
      <>
        <p>{t.noMatch}</p>
        <Link href="/lobby">{t.toLobby}</Link>
      </>
    );
  return (
    <>
      <ArmyForm key={matchId} matchId={matchId as MatchId} />
      <ResumedToast />
    </>
  );
}

function ArmyForm({ matchId }: { matchId: MatchId }) {
  const router = useRouter();
  const formId = useId();
  const [loaded, setLoaded] = useState<{ catalog: Catalog; models: AiModelOption[] } | null>(null);
  const [slot, setSlot] = useState<Slot | "done" | VoidReason>("done");
  const [faction, setFaction] = useState<FactionId>("rok");
  const [counts, setCounts] = useState<Counts>({});
  const [command, setCommand] = useState<CommandForm>(() => defaultCommand([]));
  const [error, setError] = useState<string | null>(null);
  const [keyMissing, setKeyMissing] = useState<Provider | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    const api = getGameApi();
    Promise.all([api.catalog(), api.aiModels(), openSlot(api, matchId)]).then(
      ([catalog, models, s]) => {
        if (!live) return;
        setLoaded({ catalog, models });
        setCommand(defaultCommand(models, typeof s === "string" ? undefined : s.kind));
        setSlot((x) => (x === "setup" || x === "version" ? x : s)); // 먼저 온 무효를 늦은 첫 읽기가 덮지 않게
      },
      (e) => live && setError(armyError(e)),
    );
    return () => {
      live = false;
    };
  }, [matchId]);

  // 쓰던 편성을 건드리지 않게, 편성 단계가 끝났는지만 다시 읽는다: 무효면 그 안내, 배치나 전투로 넘어갔으면 그리로 가는 길
  const refresh = useCallback(() => {
    getGameApi()
      .sync(matchId)
      .then((s) => s.phase !== "loadout" && setSlot(voidReason(s) ?? "done"), () => {});
  }, [matchId]);
  useEffect(() => getGameApi().onNotify({ kind: "match", matchId }, refresh), [matchId, refresh]);

  if (!loaded)
    return error ? (
      <>
        <p role="alert">{error}</p>
        <Link href="/lobby">{t.toLobby}</Link>
      </>
    ) : (
      <p>{t.loading}</p>
    );

  if (slot === "setup" || slot === "version") return <VoidNotice reason={slot} />;
  if (slot === "done")
    return (
      <>
        <p>{t.done}</p>
        <Link href={`/battle?match=${matchId}`}>{t.toBattle}</Link>
      </>
    );

  const { catalog, models } = loaded;
  const league = slot.kind === "league";
  const types = catalog.unitTypes.filter((u) => u.faction === faction);
  const standard = catalog.standardLoadouts.find((l) => l.faction === faction)?.units ?? [];
  const army = league ? toCounts(standard) : counts;
  const lines = toLines(types, army);
  const credits = slot.credits[faction];
  const blocked = problem(types, army, credits);

  function pickFaction(f: FactionId) {
    setFaction(f);
    setCounts({});
  }

  // 외부 AI 키는 등록 여부만 본다. 없으면 여기서 막고 설정으로 안내한다
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (typeof slot === "string" || blocked || lines.length === 0) return;
    setBusy(true);
    setError(null);
    setKeyMissing(null);
    const api = getGameApi();
    try {
      if (command.mode === "external" && !(await api.keyStatus()).some((k) => k.provider === command.provider && k.registered)) {
        setKeyMissing(command.provider);
      } else {
        const sent = sendThenRead(
          () => api.submitLoadout(matchId, { faction, units: lines, command: toSetup(command), as: slot.as }),
          () => openSlot(api, matchId),
        );
        // 요청 중 다른 화면으로 옮겼으면 응답이 와도 전투 화면으로 끌고 가지 않는다(14)
        await thenIfStillHere(sent, ({ error, now: next }) => {
          if (typeof next === "string") return router.push(`/battle?match=${matchId}`);
          if (!next || next.side === slot.side) throw error; // 이 진영의 편성은 아직 받아들여지지 않았다
          setSlot(next);
          setCounts({});
          setCommand(defaultCommand(models, next.kind)); // 진영마다 따로 정한다(35)
        });
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === "key_missing") setKeyMissing(command.provider);
      else setError(armyError(err));
    }
    setBusy(false);
  }

  return (
    <>
      <p className={styles.subtitle}>{t.sideTitle(t.sides[slot.side], ko.lobby.kinds[slot.kind])}</p>
      <LoadoutBar matchId={matchId} remainingMs={slot.remainingMs} at={slot.at} refresh={refresh} />
      <div className={styles.army}>
        <form id={formId} onSubmit={(e) => void submit(e)} className={styles.main}>
          <Panel>
            <FactionPicker factions={catalog.factions} side={slot.side} value={faction} onChange={pickFaction} />
          </Panel>
          <Panel title={league ? t.standardTitle : t.units}>
            {league && <p className={styles.note}>{t.standardNote}</p>}
            <UnitTable types={types} counts={army} credits={credits} onChange={league ? undefined : setCounts} />
          </Panel>
          <Panel title={t.command.title}>
            <CommandSetup kind={slot.kind} models={models} value={command} onChange={(c) => (setCommand(c), setKeyMissing(null))} />
          </Panel>
        </form>
        <Panel title={t.ledger}>
          <p className={styles.remaining}>
            <output className={styles.big} aria-label={t.remaining}>
              {credits - spent(types, army)}
            </output>{" "}
            {t.of(credits)}
          </p>
          <p className={styles.note}>{slot.side === "attacker" ? t.attackerNote : t.defenderNote}</p>
          <p role="status" className={styles.note}>{bonusText(catalog.factions.find((f) => f.id === faction)!, slot.side, "note")}</p>
          <dl className={styles.facts}>
            <dt>{t.unitCount}</dt>
            <dd>{lines.reduce((n, l) => n + l.count, 0)}</dd>
          </dl>
          {blocked && <p role="alert">{t.problems[blocked]}</p>}
          {!league && (
            <SavedLoadouts
              factions={catalog.factions}
              draft={{ faction, units: lines }}
              onLoad={(s) => {
                setFaction(s.faction);
                setCounts(toCounts(s.units));
              }}
            />
          )}
          {lines.length === 0 && <p className={styles.note}>{t.empty}</p>}
          <Button variant="primary" type="submit" form={formId} disabled={busy || !!blocked || lines.length === 0}>
            {t.submit}
          </Button>
          {keyMissing && (
            <p role="alert">
              {t.keyMissing(ko.leaderboard.providers[keyMissing])} <Link href="/settings">{t.toSettings}</Link>
            </p>
          )}
          {error && <p role="alert">{error}</p>}
        </Panel>
      </div>
    </>
  );
}
